/**
 * Privacy footprint: what Asterism keeps on this device, how much room it takes, and which
 * promises hold for it.
 *
 * Pure and deterministic: the same measurements and `measuredAt` give the same report. The report
 * holds numbers, timestamps and codes only. Nothing from the input is passed on as text, so
 * neither a project name, a note nor a token can reach the summary, whatever the input contains.
 *
 * A promise is only called kept when the facts support it. A key in unencrypted browser storage,
 * changes on GitHub, a backup in a Gist and a remote AI provider are pointed out instead.
 */
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** In the order of the report; the first one wins a tie for the largest. */
export const FOOTPRINT_CATEGORIES = [
  "library",
  "decisions",
  "queue",
  "reviews",
  "rules",
  "watchlist",
  "briefs",
  "snapshots",
  "cache",
  "settings",
] as const;
export type FootprintCategoryId = (typeof FOOTPRINT_CATEGORIES)[number];

/** One measurement. Several for the same category add up; an unknown category is ignored. */
export interface FootprintMetric {
  category: FootprintCategoryId;
  /** Null when the entries cannot be counted. Negative figures count as 0. */
  items?: number | null;
  /** Null when the size could not be measured. Negative figures count as 0. */
  bytes?: number | null;
}

/** What the browser reports about its storage; the figures are estimates. */
export interface FootprintStorageInput {
  usage?: number | null;
  quota?: number | null;
  /** Whether the browser promised not to clear the data on its own. */
  persisted?: boolean | null;
}

/** Where keys and tokens are kept; the least protected place counts. */
export type FootprintCredentialStore = "none" | "environment" | "keychain" | "browser" | "memory";

export interface FootprintFacts {
  platform?: "browser" | "desktop" | null;
  credentials?: FootprintCredentialStore | null;
  /** Whether kept projects and tracked people may be changed on the GitHub account too. */
  githubSync?: boolean | null;
  gistBackup?: "off" | "manual" | "automatic" | null;
  aiProvider?: "off" | "local" | "remote" | null;
}

export interface FootprintInput {
  metrics?: readonly (FootprintMetric | null | undefined)[] | null;
  storage?: FootprintStorageInput | null;
  facts?: FootprintFacts | null;
}

export interface FootprintCategoryReport {
  id: FootprintCategoryId;
  items: number | null;
  /** Null when nothing about the size is known. */
  bytes: number | null;
  /** Part of the measured total, 0 to 100 with one decimal. Null when the size is unknown. */
  sharePercent: number | null;
}

export interface FootprintStorageReport {
  usage: number;
  quota: number;
  /** 0 to 100 with one decimal. */
  usedPercent: number;
  /** `high` from FOOTPRINT_STORAGE_HIGH_PERCENT on. */
  level: "ok" | "high";
}

export type FootprintGuaranteeId =
  | "local_only"
  | "credentials"
  | "clean_exports"
  | "outbound"
  | "no_telemetry"
  | "control";

/** `notice`: true with a restriction the reader should know. `unknown`: it could not be checked. */
export type FootprintGuaranteeStatus = "kept" | "notice" | "unknown";

export interface FootprintGuarantee {
  id: FootprintGuaranteeId;
  status: FootprintGuaranteeStatus;
}

export type FootprintReason = "measured" | "empty" | "not_measured";

export interface FootprintReport {
  locale: SupportedLocale;
  reason: FootprintReason;
  measuredAt: string;
  /** Sum of the measured sizes. */
  totalBytes: number;
  totalItems: number;
  /** Some size is missing, so the total is a lower bound. */
  incomplete: boolean;
  /** Only the categories that were given, in the order of FOOTPRINT_CATEGORIES. */
  categories: FootprintCategoryReport[];
  largest: FootprintCategoryId | null;
  /** Null when the browser gives no usable figures. */
  storage: FootprintStorageReport | null;
  persisted: boolean | null;
  facts: {
    platform: "browser" | "desktop";
    credentials: FootprintCredentialStore | null;
    githubSync: boolean | null;
    gistBackup: "off" | "manual" | "automatic" | null;
    aiProvider: "off" | "local" | "remote" | null;
  };
  /** Always the same six, in the same order. */
  guarantees: FootprintGuarantee[];
}

export interface FootprintOptions {
  /** zh-TW / zh-CN / en / ja / ko; anything else falls back to en. */
  locale?: string | null;
  /** Epoch milliseconds, for deterministic results. Defaults to the current time. */
  measuredAt?: number | null;
}

/** From this part of the quota on, the storage counts as nearly full. */
export const FOOTPRINT_STORAGE_HIGH_PERCENT = 80;

const MAX_DATE_MS = 8.64e15;

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

export interface FootprintCopy {
  title: string;
  category: Record<FootprintCategoryId, { label: string; detail: string }>;
  headline: {
    measured: (size: string) => string;
    /** Some sizes are missing. */
    atLeast: (size: string) => string;
    empty: string;
    not_measured: string;
  };
  largest: (label: string, share: string) => string;
  storageUsed: (usage: string, quota: string) => string;
  storageUnsupported: string;
  storageHigh: string;
  persisted: string;
  notPersisted: string;
  status: Record<FootprintGuaranteeStatus, string>;
  guarantee: Record<FootprintGuaranteeId, string>;
  detail: {
    local_only: string;
    credentials: Record<FootprintCredentialStore | "unknown", string>;
    clean_exports: string;
    outbound: {
      publicData: string;
      githubDeviceLogin: string;
      nothingElse: string;
      githubSync: string;
      gistManual: string;
      gistAutomatic: string;
      aiLocal: string;
      aiRemote: string;
      unknown: string;
    };
    no_telemetry: string;
    control: Record<"browser" | "desktop", string>;
  };
  notMeasured: string;
  /** Labels of the exported summary. */
  summary: {
    measuredAt: string;
    total: string;
    storage: string;
    breakdown: string;
    columns: [category: string, items: string, size: string, share: string];
    guarantees: string;
    privacy: string;
  };
}

const COPY: Record<SupportedLocale, FootprintCopy> = {
  "zh-TW": {
    title: "本機資料與隱私",
    category: {
      library: { label: "我的清單", detail: "專案、星標紀錄、收藏集與檢視" },
      decisions: { label: "筆記與決定", detail: "收錄與略過、筆記、標籤、使用狀態與偏好" },
      queue: { label: "研讀清單", detail: "排定要讀的專案、複習日期與閱讀紀錄" },
      reviews: { label: "回顧與檢查清單", detail: "每週回顧與貢獻步驟的完成進度" },
      rules: { label: "自動規則", detail: "替你整理清單的規則" },
      watchlist: { label: "訊號守望台", detail: "守望規則與已讀警報" },
      briefs: { label: "摘要與解讀", detail: "產生過的專案摘要，可以重新產生" },
      snapshots: { label: "快照與備份", detail: "本機快照、復原備份、變更比較基準與上次造訪紀錄" },
      cache: { label: "快取", detail: "GitHub 的回應，會自動更新" },
      settings: { label: "設定與其他", detail: "追蹤的人、偏好設定與待同步的變更" },
    },
    headline: {
      measured: (s) => `Asterism 在這台裝置上大約存了 ${s} 的資料。`,
      atLeast: (s) => `Asterism 在這台裝置上至少存了 ${s} 的資料。`,
      empty: "這台裝置上還沒有任何資料。",
      not_measured: "這個環境無法測量資料大小。",
    },
    largest: (l, p) => `占最多的是「${l}」（${p}）。`,
    storageUsed: (u, q) => `已用 ${u}，上限約 ${q}`,
    storageUnsupported: "這個環境沒有提供儲存空間上限。",
    storageHigh: "儲存空間快滿了，建議先匯出備份。",
    persisted: "瀏覽器會保留這些資料，直到你自己刪除。",
    notPersisted: "磁碟空間不足時，瀏覽器可能會清除這些資料，請定期匯出備份。",
    status: { kept: "符合", notice: "請留意", unknown: "無法確認" },
    guarantee: {
      local_only: "資料存在本機",
      credentials: "金鑰與權杖",
      clean_exports: "備份不含金鑰",
      outbound: "對外連線",
      no_telemetry: "沒有遙測",
      control: "由你掌控",
    },
    detail: {
      local_only: "這裡列出的資料都存在這台裝置上。Asterism 沒有帳號，也沒有自己的伺服器。",
      credentials: {
        none: "目前沒有儲存任何金鑰或權杖。",
        environment: "金鑰來自環境變數，不會存進瀏覽器。",
        keychain: "金鑰存放在作業系統的鑰匙圈。",
        memory: "你輸入的金鑰只留在記憶體中，關閉應用程式後就會消失。",
        browser: "你輸入的金鑰以未加密的形式存在這個瀏覽器。改用環境變數或桌面版的系統鑰匙圈會更安全。",
        unknown: "無法確認金鑰存放在哪裡。",
      },
      clean_exports: "JSON 備份與這份摘要都不含 API 金鑰或權杖。備份檔會包含你的筆記，分享前請留意。",
      outbound: {
        publicData: "應用程式會向 GitHub、Hacker News 等服務讀取公開的專案資料。",
        githubDeviceLogin: "只有在你點選 GitHub 登入時，才會向 github.com/login/device/code 與 github.com/login/oauth/access_token 發出請求。瀏覽器版會經由你設定的個人代理。",
        nothingElse: "沒有設定 Gist 備份或遠端 AI 服務。",
        githubSync: "應用程式可以用你的 GitHub 權杖替收錄的專案加星，也可以追蹤你加入的人。",
        gistManual: "你按下推送時，備份會送到你的私人 Gist。",
        gistAutomatic: "每次同步後，備份會自動送到你的私人 Gist。",
        aiLocal: "AI 在這台電腦上執行。",
        aiRemote: "使用 AI 時，專案內容與你的偏好會送到你設定的服務商。",
        unknown: "無法確認部分同步、備份與 AI 的設定。",
      },
      no_telemetry: "沒有使用分析、廣告或當機回報。",
      control: {
        browser:
          "你可以把我的清單、決定與設定匯出成 JSON，研讀清單、回顧進度與訊號守望台不在其中。清除瀏覽器的網站資料，就會刪除這裡列出的全部內容。",
        desktop:
          "你可以把我的清單、決定與設定匯出成 JSON，研讀清單、回顧進度與訊號守望台不在其中。資料檔案都在桌面版的資料夾裡，可以自行刪除。",
      },
    },
    notMeasured: "未測量",
    summary: {
      measuredAt: "測量時間",
      total: "總計",
      storage: "儲存空間",
      breakdown: "資料分類",
      columns: ["分類", "項目", "大小", "占比"],
      guarantees: "隱私檢查",
      privacy: "這份摘要只有數量與大小，不含專案名稱、筆記、帳號或權杖。",
    },
  },
  "zh-CN": {
    title: "本地数据与隐私",
    category: {
      library: { label: "我的清单", detail: "项目、星标记录、收藏集与视图" },
      decisions: { label: "笔记与决定", detail: "收录与略过、笔记、标签、使用状态与偏好" },
      queue: { label: "研读清单", detail: "计划阅读的项目、复习日期与阅读记录" },
      reviews: { label: "回顾与检查清单", detail: "每周回顾与贡献步骤的完成进度" },
      rules: { label: "自动规则", detail: "替你整理清单的规则" },
      watchlist: { label: "信号守望台", detail: "守望规则与已读警报" },
      briefs: { label: "摘要与解读", detail: "生成过的项目摘要，可以重新生成" },
      snapshots: { label: "快照与备份", detail: "本地快照、恢复备份、变更对比基准与上次访问记录" },
      cache: { label: "缓存", detail: "GitHub 的响应，会自动更新" },
      settings: { label: "设置与其他", detail: "关注的人、偏好设置与待同步的更改" },
    },
    headline: {
      measured: (s) => `Asterism 在这台设备上大约存了 ${s} 的数据。`,
      atLeast: (s) => `Asterism 在这台设备上至少存了 ${s} 的数据。`,
      empty: "这台设备上还没有任何数据。",
      not_measured: "这个环境无法测量数据大小。",
    },
    largest: (l, p) => `占比最高的是“${l}”（${p}）。`,
    storageUsed: (u, q) => `已用 ${u}，上限约 ${q}`,
    storageUnsupported: "这个环境没有提供存储空间上限。",
    storageHigh: "存储空间快满了，建议先导出备份。",
    persisted: "浏览器会保留这些数据，直到你自己删除。",
    notPersisted: "磁盘空间不足时，浏览器可能会清除这些数据，请定期导出备份。",
    status: { kept: "符合", notice: "请留意", unknown: "无法确认" },
    guarantee: {
      local_only: "数据存在本地",
      credentials: "密钥与令牌",
      clean_exports: "备份不含密钥",
      outbound: "对外连接",
      no_telemetry: "没有遥测",
      control: "由你掌控",
    },
    detail: {
      local_only: "这里列出的数据都存在这台设备上。Asterism 没有账号，也没有自己的服务器。",
      credentials: {
        none: "目前没有存储任何密钥或令牌。",
        environment: "密钥来自环境变量，不会存进浏览器。",
        keychain: "密钥存放在操作系统的钥匙串。",
        memory: "你输入的密钥只保留在内存中，关闭应用后就会消失。",
        browser: "你输入的密钥以未加密的形式存在这个浏览器。改用环境变量或桌面版的系统钥匙串会更安全。",
        unknown: "无法确认密钥存放在哪里。",
      },
      clean_exports: "JSON 备份与这份摘要都不含 API 密钥或令牌。备份文件会包含你的笔记，分享前请留意。",
      outbound: {
        publicData: "应用会向 GitHub、Hacker News 等服务读取公开的项目数据。",
        githubDeviceLogin: "只有在你点击 GitHub 登录时，才会请求 github.com/login/device/code 和 github.com/login/oauth/access_token。浏览器版通过你设置的个人代理发送请求。",
        nothingElse: "没有设置 Gist 备份或远程 AI 服务。",
        githubSync: "应用可以用你的 GitHub 令牌给你收录的项目加星，也可以关注你添加的人。",
        gistManual: "你点击推送时，备份会发送到你的私有 Gist。",
        gistAutomatic: "每次同步后，备份会自动发送到你的私有 Gist。",
        aiLocal: "AI 在这台电脑上运行。",
        aiRemote: "使用 AI 时，项目内容与你的偏好会发送到你设置的服务商。",
        unknown: "无法确认部分同步、备份与 AI 的设置。",
      },
      no_telemetry: "没有使用分析、广告或崩溃报告。",
      control: {
        browser:
          "你可以把我的清单、决定与设置导出成 JSON，研读清单、回顾进度与信号守望台不在其中。清除浏览器的网站数据，就会删除这里列出的全部内容。",
        desktop:
          "你可以把我的清单、决定与设置导出成 JSON，研读清单、回顾进度与信号守望台不在其中。数据文件都在桌面版的文件夹里，可以自行删除。",
      },
    },
    notMeasured: "未测量",
    summary: {
      measuredAt: "测量时间",
      total: "总计",
      storage: "存储空间",
      breakdown: "数据分类",
      columns: ["分类", "项目", "大小", "占比"],
      guarantees: "隐私检查",
      privacy: "这份摘要只有数量与大小，不含项目名称、笔记、账号或令牌。",
    },
  },
  en: {
    title: "Local data and privacy",
    category: {
      library: { label: "Library", detail: "Projects, star history, collections and views" },
      decisions: {
        label: "Notes and decisions",
        detail: "What you kept or skipped, notes, tags, usage and taste",
      },
      queue: { label: "Reading queue", detail: "Projects to read, their review dates and reading sessions" },
      reviews: {
        label: "Reviews and checklists",
        detail: "Progress of weekly reviews and contribution steps",
      },
      rules: { label: "Auto rules", detail: "Rules that organize the library for you" },
      watchlist: { label: "Signal watchlist", detail: "Watch rules and the alerts you have read" },
      briefs: { label: "Summaries and briefs", detail: "Texts about projects; they can be made again" },
      snapshots: {
        label: "Snapshots and backups",
        detail: "Local snapshots, recovery backups, the changelog baseline and your last visit",
      },
      cache: { label: "Cache", detail: "Answers from GitHub; refreshed on their own" },
      settings: { label: "Settings and other", detail: "Tracked people, preferences and unsent changes" },
    },
    headline: {
      measured: (s) => `Asterism keeps about ${s} on this device.`,
      atLeast: (s) => `Asterism keeps at least ${s} on this device.`,
      empty: "Nothing is stored on this device yet.",
      not_measured: "The size of the data cannot be measured in this environment.",
    },
    largest: (l, p) => `The largest part is ${l} (${p}).`,
    storageUsed: (u, q) => `${u} used of about ${q}`,
    storageUnsupported: "This environment does not report a storage limit.",
    storageHigh: "The storage is nearly full. Export a backup to be safe.",
    persisted: "The browser keeps this data until you delete it.",
    notPersisted:
      "The browser may clear this data when the disk runs low, so export a backup now and then.",
    status: { kept: "In place", notice: "Please note", unknown: "Not verified" },
    guarantee: {
      local_only: "Data stays on this device",
      credentials: "Keys and tokens",
      clean_exports: "Backups without keys",
      outbound: "Outside connections",
      no_telemetry: "No telemetry",
      control: "You are in control",
    },
    detail: {
      local_only:
        "Everything listed here is stored on this device. Asterism has no accounts and no server of its own.",
      credentials: {
        none: "No key or token is stored.",
        environment: "Keys come from environment variables and are not stored in the browser.",
        keychain: "Keys are stored in the keychain of the operating system.",
        memory: "A key you entered is kept in memory only and is gone once the app closes.",
        browser:
          "A key you entered is stored in this browser without encryption. Environment variables, or the system keychain of the desktop app, are safer.",
        unknown: "It could not be determined where keys are stored.",
      },
      clean_exports:
        "JSON backups and this summary contain no API keys or tokens. Backups do contain your notes, so check before you share one.",
      outbound: {
        publicData: "The app reads public project data from services such as GitHub and Hacker News.",
        githubDeviceLogin: "GitHub sign-in contacts github.com/login/device/code and github.com/login/oauth/access_token only when you start it. In a browser, these requests go through the personal proxy you configure.",
        nothingElse: "No Gist backup and no remote AI provider is set up.",
        githubSync: "With your GitHub token, the app can star projects you keep and follow people you track.",
        gistManual: "A backup goes to your private Gist when you push one.",
        gistAutomatic: "A backup goes to your private Gist after every sync.",
        aiLocal: "AI runs on this computer.",
        aiRemote:
          "When you use AI, project details and your preferences go to the provider you set up.",
        unknown: "Some of the settings for sync, backup and AI could not be checked.",
      },
      no_telemetry: "There are no analytics, no ads and no crash reports.",
      control: {
        browser:
          "You can export the library, decisions and settings as JSON. The reading queue, review progress and the watchlist are not part of that file. Clearing the site data in your browser deletes everything listed here.",
        desktop:
          "You can export the library, decisions and settings as JSON. The reading queue, review progress and the watchlist are not part of that file. The data files are in the folder of the desktop app, where you can delete them.",
      },
    },
    notMeasured: "Not measured",
    summary: {
      measuredAt: "Measured",
      total: "Total",
      storage: "Storage",
      breakdown: "Breakdown",
      columns: ["Category", "Items", "Size", "Share"],
      guarantees: "Privacy checklist",
      privacy:
        "This summary contains counts and sizes only: no project names, notes, account names or tokens.",
    },
  },
  ja: {
    title: "ローカルデータとプライバシー",
    category: {
      library: { label: "マイリスト", detail: "プロジェクト、スター履歴、コレクション、ビュー" },
      decisions: { label: "メモと判断", detail: "保存とスキップ、メモ、タグ、利用状況、好み" },
      queue: { label: "読書キュー", detail: "読む予定のプロジェクト、復習日、読書の記録" },
      reviews: { label: "レビューとチェックリスト", detail: "週次レビューとコントリビューション手順の進み具合" },
      rules: { label: "自動ルール", detail: "ライブラリを自動で整理するルール" },
      watchlist: { label: "シグナルウォッチリスト", detail: "ウォッチルールと既読のアラート" },
      briefs: { label: "要約と解説", detail: "作成済みの要約。もう一度作成できます" },
      snapshots: {
        label: "スナップショットとバックアップ",
        detail: "スナップショット、復旧用データ、変更履歴の基準、前回の訪問",
      },
      cache: { label: "キャッシュ", detail: "GitHub の応答。自動で更新されます" },
      settings: { label: "設定とその他", detail: "追跡中の人、設定、未送信の変更" },
    },
    headline: {
      measured: (s) => `Asterism はこの端末に約 ${s} のデータを保存しています。`,
      atLeast: (s) => `Asterism はこの端末に少なくとも ${s} のデータを保存しています。`,
      empty: "この端末にはまだ何も保存されていません。",
      not_measured: "この環境ではデータのサイズを測定できません。",
    },
    largest: (l, p) => `最も大きいのは「${l}」（${p}）です。`,
    storageUsed: (u, q) => `${u} 使用、上限は約 ${q}`,
    storageUnsupported: "この環境では保存容量の上限を取得できません。",
    storageHigh: "保存容量が残りわずかです。バックアップの書き出しをおすすめします。",
    persisted: "このデータは、自分で削除するまでブラウザに保持されます。",
    notPersisted:
      "ディスクの空きが少なくなると、ブラウザがこのデータを消去することがあります。定期的にバックアップを書き出してください。",
    status: { kept: "問題なし", notice: "要確認", unknown: "確認できません" },
    guarantee: {
      local_only: "データは端末内に保存",
      credentials: "キーとトークン",
      clean_exports: "キーを含まないバックアップ",
      outbound: "外部との通信",
      no_telemetry: "テレメトリなし",
      control: "管理するのは自分",
    },
    detail: {
      local_only:
        "ここに表示したデータはすべてこの端末に保存されています。Asterism にはアカウントも独自のサーバーもありません。",
      credentials: {
        none: "キーやトークンは保存されていません。",
        environment: "キーは環境変数から読み取られ、ブラウザには保存されません。",
        keychain: "キーは OS のキーチェーンに保存されています。",
        memory: "入力したキーはメモリ内にのみ保持され、アプリを終了すると消えます。",
        browser:
          "入力したキーは、暗号化されずにこのブラウザに保存されています。環境変数か、デスクトップ版のシステムキーチェーンのほうが安全です。",
        unknown: "キーの保存場所を確認できませんでした。",
      },
      clean_exports:
        "JSON バックアップとこの要約に API キーやトークンは含まれません。バックアップにはメモが含まれるため、共有する前に確認してください。",
      outbound: {
        publicData: "GitHub や Hacker News などから、公開されているプロジェクト情報を読み取ります。",
        githubDeviceLogin: "GitHub サインインを開始したときだけ github.com/login/device/code と github.com/login/oauth/access_token に接続します。ブラウザー版では設定した個人用プロキシを経由します。",
        nothingElse: "Gist バックアップと外部の AI サービスは設定されていません。",
        githubSync: "GitHub トークンを使って、保存したプロジェクトにスターを付け、追跡する人をフォローすることがあります。",
        gistManual: "プッシュしたときに、バックアップが自分の非公開 Gist に送信されます。",
        gistAutomatic: "同期のたびに、バックアップが自分の非公開 Gist に送信されます。",
        aiLocal: "AI はこのコンピューターで動作します。",
        aiRemote: "AI を使うと、プロジェクトの情報と好みが、設定した提供元に送信されます。",
        unknown: "同期、バックアップ、AI の設定の一部を確認できませんでした。",
      },
      no_telemetry: "利用状況の分析、広告、クラッシュレポートはありません。",
      control: {
        browser:
          "マイリスト、判断、設定は JSON で書き出せます。読書キュー、レビューの進み具合、シグナルウォッチリストは含まれません。ブラウザのサイトデータを消去すると、ここに表示したデータはすべて削除されます。",
        desktop:
          "マイリスト、判断、設定は JSON で書き出せます。読書キュー、レビューの進み具合、シグナルウォッチリストは含まれません。データファイルはデスクトップ版のフォルダーにあり、自分で削除できます。",
      },
    },
    notMeasured: "未測定",
    summary: {
      measuredAt: "測定日時",
      total: "合計",
      storage: "保存容量",
      breakdown: "データの内訳",
      columns: ["分類", "件数", "サイズ", "割合"],
      guarantees: "プライバシーの確認",
      privacy: "この要約は件数とサイズだけです。プロジェクト名、メモ、アカウント名、トークンは含まれません。",
    },
  },
  ko: {
    title: "로컬 데이터와 개인정보",
    category: {
      library: { label: "내 목록", detail: "프로젝트, 스타 기록, 컬렉션, 보기" },
      decisions: { label: "메모와 결정", detail: "보관과 건너뛰기, 메모, 태그, 사용 상태, 취향" },
      queue: { label: "독서 큐", detail: "읽을 프로젝트, 복습 날짜, 읽기 기록" },
      reviews: { label: "리뷰와 체크리스트", detail: "주간 리뷰와 기여 단계의 진행 상황" },
      rules: { label: "자동 규칙", detail: "라이브러리를 자동으로 정리하는 규칙" },
      watchlist: { label: "시그널 워치리스트", detail: "워치 규칙과 읽은 알림" },
      briefs: { label: "요약과 해설", detail: "만들어 둔 프로젝트 요약, 다시 만들 수 있음" },
      snapshots: { label: "스냅샷과 백업", detail: "로컬 스냅샷, 복구 백업, 변경 비교 기준, 지난 방문" },
      cache: { label: "캐시", detail: "GitHub 응답, 자동으로 갱신됨" },
      settings: { label: "설정과 기타", detail: "추적하는 사람, 환경설정, 보내지 않은 변경" },
    },
    headline: {
      measured: (s) => `Asterism이 이 기기에 약 ${s}의 데이터를 저장하고 있습니다.`,
      atLeast: (s) => `Asterism이 이 기기에 최소 ${s}의 데이터를 저장하고 있습니다.`,
      empty: "이 기기에 아직 저장된 데이터가 없습니다.",
      not_measured: "이 환경에서는 데이터 크기를 잴 수 없습니다.",
    },
    largest: (l, p) => `가장 큰 항목은 ‘${l}’(${p})입니다.`,
    storageUsed: (u, q) => `${u} 사용, 한도 약 ${q}`,
    storageUnsupported: "이 환경은 저장 공간 한도를 알려 주지 않습니다.",
    storageHigh: "저장 공간이 거의 찼습니다. 백업을 내보내 두세요.",
    persisted: "직접 삭제할 때까지 브라우저가 이 데이터를 보관합니다.",
    notPersisted: "디스크 공간이 부족하면 브라우저가 이 데이터를 지울 수 있으니 가끔 백업을 내보내세요.",
    status: { kept: "지켜짐", notice: "확인 필요", unknown: "확인 불가" },
    guarantee: {
      local_only: "데이터는 이 기기에 저장",
      credentials: "키와 토큰",
      clean_exports: "키가 없는 백업",
      outbound: "외부 연결",
      no_telemetry: "원격 측정 없음",
      control: "직접 관리",
    },
    detail: {
      local_only:
        "여기에 나온 데이터는 모두 이 기기에 저장됩니다. Asterism에는 계정도 자체 서버도 없습니다.",
      credentials: {
        none: "저장된 키나 토큰이 없습니다.",
        environment: "키는 환경 변수에서 읽으며 브라우저에 저장하지 않습니다.",
        keychain: "키는 운영체제의 키체인에 저장됩니다.",
        memory: "입력한 키는 메모리에만 있으며 앱을 종료하면 사라집니다.",
        browser:
          "입력한 키가 암호화되지 않은 채 이 브라우저에 저장되어 있습니다. 환경 변수나 데스크톱 앱의 시스템 키체인이 더 안전합니다.",
        unknown: "키가 저장된 위치를 확인할 수 없습니다.",
      },
      clean_exports:
        "JSON 백업과 이 요약에는 API 키나 토큰이 없습니다. 백업에는 메모가 들어 있으니 공유하기 전에 확인하세요.",
      outbound: {
        publicData: "GitHub, Hacker News 같은 서비스에서 공개된 프로젝트 정보를 읽습니다.",
        githubDeviceLogin: "GitHub 로그인을 시작할 때만 github.com/login/device/code와 github.com/login/oauth/access_token에 요청합니다. 브라우저에서는 설정한 개인 프록시를 사용합니다.",
        nothingElse: "Gist 백업과 외부 AI 서비스는 설정되어 있지 않습니다.",
        githubSync: "GitHub 토큰으로 보관한 프로젝트에 스타를 추가하고 추적하는 사람을 팔로우할 수 있습니다.",
        gistManual: "직접 푸시하면 백업이 내 비공개 Gist로 전송됩니다.",
        gistAutomatic: "동기화할 때마다 백업이 내 비공개 Gist로 전송됩니다.",
        aiLocal: "AI는 이 컴퓨터에서 실행됩니다.",
        aiRemote: "AI를 사용하면 프로젝트 정보와 취향이 설정한 제공업체로 전송됩니다.",
        unknown: "동기화, 백업, AI 설정 일부를 확인할 수 없습니다.",
      },
      no_telemetry: "사용 분석, 광고, 오류 보고가 없습니다.",
      control: {
        browser:
          "내 목록, 결정, 설정은 JSON으로 내보낼 수 있습니다. 독서 큐, 리뷰 진행 상황, 시그널 워치리스트는 포함되지 않습니다. 브라우저의 사이트 데이터를 지우면 여기에 나온 데이터가 모두 삭제됩니다.",
        desktop:
          "내 목록, 결정, 설정은 JSON으로 내보낼 수 있습니다. 독서 큐, 리뷰 진행 상황, 시그널 워치리스트는 포함되지 않습니다. 데이터 파일은 데스크톱 앱 폴더에 있으며 직접 삭제할 수 있습니다.",
      },
    },
    notMeasured: "측정 안 됨",
    summary: {
      measuredAt: "측정 시각",
      total: "합계",
      storage: "저장 공간",
      breakdown: "데이터 분류",
      columns: ["분류", "항목", "크기", "비율"],
      guarantees: "개인정보 점검",
      privacy: "이 요약에는 개수와 크기만 있으며 프로젝트 이름, 메모, 계정 이름, 토큰은 없습니다.",
    },
  },
};

/** The texts of a locale, English for anything unknown. */
export function footprintCopy(locale?: string | null): FootprintCopy {
  return COPY[normalizeLocale(locale, "en")];
}

// ---------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------

/** Length of a text in UTF-8, without encoding it. */
export function utf8ByteLength(text: string): number {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) continue;
    if (code < 0x800) bytes += 1;
    // Each half of a surrogate pair takes 2 of the 4 bytes; a lone half becomes U+FFFD (3 bytes).
    else if (code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 2;
      i++;
    } else bytes += 2;
  }
  return bytes;
}

/** Size of a value saved as JSON: 0 for undefined, null when it cannot be saved as JSON. */
export function estimateJsonBytes(value: unknown): number | null {
  if (value === undefined) return 0;
  try {
    const json = JSON.stringify(value) as string | undefined;
    return json === undefined ? 0 : utf8ByteLength(json);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/** A whole figure from 0 to MAX_SAFE_INTEGER, or null for anything that is not a finite number. */
function toFigure(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value)));
}

const addFigures = (a: number, b: number) => Math.min(Number.MAX_SAFE_INTEGER, a + b);

/** 0 to 100 with one decimal. */
function percentOf(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((part / whole) * 1000) / 10));
}

function oneOf<T extends string>(value: unknown, known: readonly T[]): T | null {
  return known.find((entry) => entry === value) ?? null;
}

function readStorage(input: FootprintStorageInput | null | undefined): FootprintStorageReport | null {
  const usage = toFigure(input?.usage);
  const quota = toFigure(input?.quota);
  if (usage === null || !quota) return null;
  const usedPercent = percentOf(usage, quota);
  return { usage, quota, usedPercent, level: usedPercent >= FOOTPRINT_STORAGE_HIGH_PERCENT ? "high" : "ok" };
}

function readFacts(input: FootprintFacts | null | undefined): FootprintReport["facts"] {
  return {
    platform: input?.platform === "desktop" ? "desktop" : "browser",
    credentials: oneOf(input?.credentials, ["none", "environment", "keychain", "browser", "memory"]),
    githubSync: typeof input?.githubSync === "boolean" ? input.githubSync : null,
    gistBackup: oneOf(input?.gistBackup, ["off", "manual", "automatic"]),
    aiProvider: oneOf(input?.aiProvider, ["off", "local", "remote"]),
  };
}

function checkGuarantees({ credentials, githubSync, gistBackup, aiProvider }: FootprintReport["facts"]): FootprintGuarantee[] {
  const leaves = githubSync === true || (gistBackup !== null && gistBackup !== "off") || aiProvider === "remote";
  return [
    { id: "local_only", status: "kept" },
    {
      id: "credentials",
      status: credentials === null ? "unknown" : credentials === "browser" ? "notice" : "kept",
    },
    { id: "clean_exports", status: "kept" },
    {
      id: "outbound",
      status: leaves ? "notice" : [githubSync, gistBackup, aiProvider].includes(null) ? "unknown" : "kept",
    },
    { id: "no_telemetry", status: "kept" },
    { id: "control", status: "kept" },
  ];
}

/** Turns measurements into a footprint report. Never throws on malformed figures. */
export function buildPrivacyFootprint(
  input: FootprintInput | null | undefined,
  options: FootprintOptions = {},
): FootprintReport {
  const locale = normalizeLocale(options.locale, "en");
  const given = options.measuredAt;
  const measuredMs =
    typeof given === "number" && Number.isFinite(given) && Math.abs(given) <= MAX_DATE_MS ? given : Date.now();

  const sums = new Map<FootprintCategoryId, { items: number | null; bytes: number | null }>();
  let incomplete = false;
  const metrics: unknown = input?.metrics;
  for (const metric of Array.isArray(metrics) ? (metrics as FootprintInput["metrics"] & object) : []) {
    const id = oneOf(metric?.category, FOOTPRINT_CATEGORIES);
    if (!id) continue;
    const sum = sums.get(id) ?? { items: null, bytes: null };
    const items = toFigure(metric?.items);
    const bytes = toFigure(metric?.bytes);
    if (items !== null) sum.items = addFigures(sum.items ?? 0, items);
    if (bytes !== null) sum.bytes = addFigures(sum.bytes ?? 0, bytes);
    else incomplete = true;
    sums.set(id, sum);
  }

  let totalBytes = 0;
  let totalItems = 0;
  let measured = false;
  for (const { items, bytes } of sums.values()) {
    totalItems = addFigures(totalItems, items ?? 0);
    totalBytes = addFigures(totalBytes, bytes ?? 0);
    measured ||= bytes !== null;
  }

  let largest: FootprintCategoryId | null = null;
  const categories = FOOTPRINT_CATEGORIES.flatMap((id): FootprintCategoryReport[] => {
    const sum = sums.get(id);
    if (!sum) return [];
    if (sum.bytes && sum.bytes > (largest ? (sums.get(largest)?.bytes ?? 0) : 0)) largest = id;
    return [{ id, ...sum, sharePercent: sum.bytes === null ? null : percentOf(sum.bytes, totalBytes) }];
  });

  const facts = readFacts(input?.facts);
  const persisted = input?.storage?.persisted;
  return {
    locale,
    reason: !measured
      ? "not_measured"
      : totalBytes === 0 && totalItems === 0 && !incomplete
        ? "empty"
        : "measured",
    measuredAt: new Date(measuredMs).toISOString(),
    totalBytes,
    totalItems,
    incomplete,
    categories,
    largest,
    storage: readStorage(input?.storage),
    persisted: typeof persisted === "boolean" ? persisted : null,
    facts,
    guarantees: checkGuarantees(facts),
  };
}

// ---------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------

/** Every supported language groups by three with commas and writes a decimal point. */
export function formatFootprintCount(n: number | null | undefined): string {
  const figure = toFigure(n);
  return figure === null ? "—" : String(figure).replace(/\B(?=(\d{3})+$)/g, ",");
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

/** 1536 becomes "1.5 KB"; 1 KB is 1,024 bytes. A dash for a size that is not known. */
export function formatFootprintBytes(bytes: number | null | undefined): string {
  let value = toFigure(bytes);
  if (value === null) return "—";
  let unit = 0;
  // Rounding can reach the next unit: 1048575 bytes are 1 MB, not 1024 KB.
  while (unit < BYTE_UNITS.length - 1 && Math.round(value * 10) / 10 >= 1024) {
    value /= 1024;
    unit += 1;
  }
  return `${Math.round(value * 10) / 10} ${BYTE_UNITS[unit]}`;
}

/** "12.3%", and "<0.1%" for something that is there but would round to nothing. */
export function formatFootprintShare(percent: number | null | undefined, bytes?: number | null): string {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return "—";
  const clamped = Math.min(100, Math.max(0, Math.round(percent * 10) / 10));
  return clamped === 0 && (toFigure(bytes) ?? 0) > 0 ? "<0.1%" : `${clamped}%`;
}

/** Chinese and Japanese sentences follow each other without a space. */
const join = (sentences: string[], locale: SupportedLocale) =>
  sentences.filter(Boolean).join(/^(?:zh|ja)/.test(locale) ? "" : " ");

/** The result in one or two sentences. */
export function describeFootprint(report: FootprintReport, locale?: string | null): string {
  const lang = normalizeLocale(locale ?? report.locale, "en");
  const copy = COPY[lang];
  if (report.reason !== "measured") return copy.headline[report.reason];
  const size = formatFootprintBytes(report.totalBytes);
  const largest = report.categories.find(({ id }) => id === report.largest);
  return join(
    [
      report.incomplete ? copy.headline.atLeast(size) : copy.headline.measured(size),
      largest
        ? copy.largest(
            copy.category[largest.id].label,
            formatFootprintShare(largest.sharePercent, largest.bytes),
          )
        : "",
    ],
    lang,
  );
}

/** What stands behind one line of the checklist, for the facts of the report. */
export function describeFootprintGuarantee(
  id: FootprintGuaranteeId,
  report: Pick<FootprintReport, "facts" | "locale">,
  locale?: string | null,
): string {
  const lang = normalizeLocale(locale ?? report.locale, "en");
  const { detail } = COPY[lang];
  const { platform, credentials, githubSync, gistBackup, aiProvider } = report.facts;
  switch (id) {
    case "credentials":
      return detail.credentials[credentials ?? "unknown"];
    case "control":
      return detail.control[platform];
    case "outbound": {
      const { outbound } = detail;
      const parts = [outbound.publicData, outbound.githubDeviceLogin];
      if (githubSync) parts.push(outbound.githubSync);
      if (gistBackup === "manual") parts.push(outbound.gistManual);
      if (gistBackup === "automatic") parts.push(outbound.gistAutomatic);
      if (aiProvider === "remote") parts.push(outbound.aiRemote);
      if ([githubSync, gistBackup, aiProvider].includes(null)) parts.push(outbound.unknown);
      else if (gistBackup === "off" && aiProvider !== "remote") parts.push(outbound.nothingElse);
      if (aiProvider === "local") parts.push(outbound.aiLocal);
      return join(parts, lang);
    }
    default:
      return detail[id];
  }
}

/** 2026-12-24 10:42 UTC. The summary is read elsewhere, so it names the time zone. */
function utcMinute(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "—" : `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * The report as a Markdown document to share. It is built from the numbers and codes of the
 * report and names no project, account or token.
 */
export function formatFootprintSummary(report: FootprintReport, locale?: string | null): string {
  const lang = normalizeLocale(locale ?? report.locale, "en");
  const copy = COPY[lang];
  const label = copy.summary;
  const { storage } = report;
  const size = (bytes: number | null) => (bytes === null ? copy.notMeasured : formatFootprintBytes(bytes));

  const lines = [
    `# ${copy.title}`,
    "",
    describeFootprint(report, lang),
    "",
    `- ${label.measuredAt}: ${utcMinute(report.measuredAt)}`,
    `- ${label.storage}: ${
      storage
        ? `${copy.storageUsed(formatFootprintBytes(storage.usage), formatFootprintBytes(storage.quota))} (${formatFootprintShare(storage.usedPercent, storage.usage)})`
        : copy.storageUnsupported
    }`,
  ];
  if (report.categories.length > 0) {
    lines.push(
      "",
      `## ${label.breakdown}`,
      "",
      `| ${label.columns.join(" | ")} |`,
      "| --- | ---: | ---: | ---: |",
      ...report.categories.map(
        ({ id, items, bytes, sharePercent }) =>
          `| ${copy.category[id].label} | ${formatFootprintCount(items)} | ${size(bytes)} | ${formatFootprintShare(sharePercent, bytes)} |`,
      ),
      `| ${label.total} | ${formatFootprintCount(report.totalItems)} | ${
        report.reason === "not_measured" ? copy.notMeasured : formatFootprintBytes(report.totalBytes)
      } | |`,
    );
  }
  lines.push(
    "",
    `## ${label.guarantees}`,
    "",
    ...report.guarantees.map(
      ({ id, status }) =>
        `- ${copy.guarantee[id]} (${copy.status[status]}): ${describeFootprintGuarantee(id, report, lang)}`,
    ),
    "",
    label.privacy,
  );
  return `${lines.join("\n")}\n`;
}

/** File name of the summary: a fixed name plus the UTC date of the report. */
export function footprintFilename(report: Pick<FootprintReport, "measuredAt">): string {
  const ms = Date.parse(report.measuredAt);
  const date = Number.isNaN(ms) ? "" : `-${new Date(ms).toISOString().slice(0, 10).replace(/[^\d-]/g, "")}`;
  return `asterism-privacy-footprint${date}.md`;
}
