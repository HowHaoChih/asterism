import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Archive, ArrowDown, Broom, ClockCounterClockwise, Copy, FolderOpen, Stethoscope, Warning } from "@phosphor-icons/react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import {
  compactStorage,
  createDesktopStateBackup,
  exportDesktopDiagnosticsReport,
  getDesktopStorageHealth,
  isTauriRuntime,
  listDesktopStateBackups,
  readDesktopStateBackup,
  restoreDesktopStateBackup,
  type DesktopStateBackup,
  type DesktopStorageHealth,
} from "../../adapters/tauri";
import { mobilePlatform } from "../../lib/platform";
import { shareOrCopyText } from "../../lib/mobileShare";
import { t } from "../../i18n";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { openDesktopBackupsFolder } from "../../lib/desktopBackup";
import { lazyView } from "../../lib/lazyView";
import { prefersReducedMotion } from "../../lib/motion";
import { flushAutosave, reloadAfterRestore } from "../../store/backupRestoreFlow";
import { previewRestore } from "./backupPreview";
import { SettingsGroup, SettingsRow } from "./controls";
import { sectionAnchorId } from "./SettingsNav";
import type { ImportJson } from "./types";

const BackupRestoreModal = lazyView(() =>
  import("../../components/BackupRestoreModal").then((m) => m.BackupRestoreModal),
);

const BackupDoctorHost = lazyView(() => import("./BackupDoctorHost").then((m) => m.BackupDoctorHost));

interface SectionCopy {
  title: string;
  desc: string;
  state: string;
  cache: string;
  snapshots: string;
  revision: string;
  none: string;
  loading: string;
  healthFailed: string;
  retry: string;
  corrupt: string;
  create: string;
  creating: string;
  created: string;
  openFolder: string;
  openingFolder: string;
  folderOpened: string;
  manage: string;
  actions: string;
  actionsDesc: string;
  maintenance: string;
  maintenanceDesc: string;
  compact: string;
  compacting: string;
  compacted: (size: string, files: string) => string;
  compactedNone: string;
  compactFailed: string;
  diagnostics: string;
  diagnosing: string;
  diagnosed: string;
  diagnosticsFailed: string;
  clipboardFailed: string;
  restored: string;
  webTitle: string;
  webDesc: string;
  webAction: string;
  doctor: string;
  doctorDesc: string;
  doctorAction: string;
  doctorImported: string;
  error: {
    list: string;
    noState: string;
    notFound: string;
    damaged: string;
    create: string;
    restore: string;
    sensitive: string;
    tooLarge: string;
    linkRefused: string;
    unsupported: string;
    io: string;
    invalidId: string;
    unavailable: string;
    folder: string;
  };
}

const COPY: Record<SupportedLocale, SectionCopy> = {
  "zh-TW": {
    title: "本機快照與儲存",
    desc: "快照只存在這台裝置上，還原前可先查看差異。",
    state: "狀態檔",
    cache: "快取",
    snapshots: "快照",
    revision: "修訂版號",
    none: "無",
    loading: "正在讀取儲存狀態…",
    healthFailed: "無法讀取儲存狀態。",
    retry: "重新讀取",
    corrupt: "先前有一份無法讀取的狀態檔，已另外保留在資料夾中。",
    create: "立即建立快照",
    creating: "建立中…",
    created: "已建立快照。",
    openFolder: "開啟備份資料夾",
    openingFolder: "開啟中…",
    folderOpened: "已開啟備份資料夾。",
    manage: "管理與還原備份",
    actions: "快照備份",
    actionsDesc: "每天自動保存一份，保留最近 5 份。",
    maintenance: "維護與診斷",
    maintenanceDesc: "清除超過 30 天沒用到的快取和中斷寫入留下的暫存檔，你的資料不受影響。",
    compact: "壓縮快取與暫存",
    compacting: "壓縮中…",
    compacted: (size, files) => `已釋放 ${size}，清理了 ${files} 個檔案。`,
    compactedNone: "沒有需要清理的檔案。",
    compactFailed: "無法壓縮儲存空間，請再試一次。",
    diagnostics: "複製去敏診斷報告",
    diagnosing: "複製中…",
    diagnosed: "已複製診斷報告。報告已移除憑證與路徑，公開貼出前仍建議快速檢視。",
    diagnosticsFailed: "無法產生診斷報告，請再試一次。",
    clipboardFailed: "無法寫入剪貼簿，請再按一次。",
    restored: "已還原快照，正在重新載入…",
    webTitle: "自動輪替快照是桌面版專屬功能",
    webDesc: "在瀏覽器中，請匯出 JSON 檔來備份，需要時再匯入。",
    webAction: "前往匯出與匯入",
    doctor: "備份檔體檢與修復",
    doctorDesc: "匯入前先檢查 JSON 備份：修復損壞與重複的專案，並遮罩疑似金鑰。檔案不會離開這台裝置。",
    doctorAction: "開啟體檢工作室",
    doctorImported: "已匯入修復後的備份。需要時可在「本機資料與備份」還原匯入前的資料。",
    error: {
      list: "無法讀取快照清單，請再試一次。",
      noState: "目前還沒有已儲存的資料可以備份。",
      notFound: "這份快照已不存在，請選擇其他快照。",
      damaged: "這份快照已損壞或版本不支援，無法還原。目前的資料沒有變動。",
      create: "無法建立快照，請再試一次。",
      restore: "無法還原快照，目前的資料沒有變動。",
      sensitive: "已停止建立快照：目前的資料含有非空白的憑證欄位（例如 API 金鑰或 GitHub Token）。你的資料沒有變動，請先到設定清除已儲存的憑證，再試一次。",
      tooLarge: "無法完成備份：資料超過 64 MB 的快照上限。目前的資料沒有變動，請先移除不需要的大型筆記或匯入內容，再試一次。",
      linkRefused: "無法存取備份資料夾：資料夾或其中的檔案是符號連結或捷徑，桌面版不會跟隨連結。你的資料沒有變動，請把應用程式資料夾移到一般資料夾，或移除該連結後再試一次。",
      unsupported: "這份快照的版本不受目前桌面版支援，無法還原，目前的資料沒有變動。請先更新 Asterism Desktop，或改選其他快照。",
      io: "無法讀寫備份資料夾，可能是權限不足、磁碟已滿，或檔案被其他程式佔用。你的資料沒有變動，請確認資料夾可寫入與磁碟空間後再試一次。",
      invalidId: "快照識別碼無效，已拒絕操作，目前的資料沒有變動。請關閉快照視窗，重新整理清單後再選一次。",
      unavailable: "備份與快照功能僅限桌面版使用。請在 Asterism Desktop 中操作，網頁版可改用「匯出備份」保存 JSON 檔。",
      folder: "無法開啟備份資料夾。請確認系統檔案管理員可用，且應用程式資料夾可以存取，再試一次。",
    },
  },
  "zh-CN": {
    title: "本地快照与存储",
    desc: "快照只保存在这台设备上，还原前可先查看差异。",
    state: "状态文件",
    cache: "缓存",
    snapshots: "快照",
    revision: "修订版本号",
    none: "无",
    loading: "正在读取存储状态…",
    healthFailed: "无法读取存储状态。",
    retry: "重新读取",
    corrupt: "之前有一份无法读取的状态文件，已另外保留在数据目录中。",
    create: "立即创建快照",
    creating: "创建中…",
    created: "已创建快照。",
    openFolder: "打开备份文件夹",
    openingFolder: "打开中…",
    folderOpened: "已打开备份文件夹。",
    manage: "管理与还原备份",
    actions: "快照备份",
    actionsDesc: "每天自动保存一份，保留最近 5 份。",
    maintenance: "维护与诊断",
    maintenanceDesc: "清除超过 30 天没用到的缓存和中断写入留下的临时文件，你的数据不受影响。",
    compact: "压缩缓存与临时文件",
    compacting: "压缩中…",
    compacted: (size, files) => `已释放 ${size}，清理了 ${files} 个文件。`,
    compactedNone: "没有需要清理的文件。",
    compactFailed: "无法压缩存储空间，请再试一次。",
    diagnostics: "复制脱敏诊断报告",
    diagnosing: "复制中…",
    diagnosed: "已复制诊断报告。报告已移除凭据与路径，公开贴出前仍建议快速检查。",
    diagnosticsFailed: "无法生成诊断报告，请再试一次。",
    clipboardFailed: "无法写入剪贴板，请再按一次。",
    restored: "已还原快照，正在重新加载…",
    webTitle: "自动轮换快照是桌面版专属功能",
    webDesc: "在浏览器中，请导出 JSON 文件来备份，需要时再导入。",
    webAction: "前往导出与导入",
    doctor: "备份文件体检与修复",
    doctorDesc: "导入前先检查 JSON 备份：修复损坏和重复的项目，并遮罩疑似密钥。文件不会离开这台设备。",
    doctorAction: "打开体检工作室",
    doctorImported: "已导入修复后的备份。需要时可在“本地数据与备份”还原导入前的数据。",
    error: {
      list: "无法读取快照列表，请重试。",
      noState: "目前还没有已保存的数据可以备份。",
      notFound: "这份快照已不存在，请选择其他快照。",
      damaged: "这份快照已损坏或版本不受支持，无法还原。当前数据没有变化。",
      create: "无法创建快照，请重试。",
      restore: "无法还原快照，当前数据没有变化。",
      sensitive: "已停止创建快照：当前数据中含有非空的凭据字段（例如 API 密钥或 GitHub Token）。你的数据没有变化，请先到设置里清除已保存的凭据，再试一次。",
      tooLarge: "无法完成备份：数据超过 64 MB 的快照上限。当前数据没有变化，请先移除不需要的大型笔记或导入内容，再试一次。",
      linkRefused: "无法访问备份文件夹：文件夹或其中的文件是符号链接或快捷方式，桌面版不会跟随链接。你的数据没有变化，请把应用数据文件夹移到普通文件夹，或移除该链接后再试一次。",
      unsupported: "这份快照的版本不受当前桌面版支持，无法还原，当前数据没有变化。请先更新 Asterism Desktop，或改选其他快照。",
      io: "无法读写备份文件夹，可能是权限不足、磁盘已满，或文件被其他程序占用。你的数据没有变化，请确认文件夹可写入以及磁盘空间后再试一次。",
      invalidId: "快照标识无效，已拒绝操作，当前数据没有变化。请关闭快照窗口，重新整理列表后再选一次。",
      unavailable: "备份与快照功能仅限桌面版使用。请在 Asterism Desktop 中操作，网页版可改用“导出备份”保存 JSON 文件。",
      folder: "无法打开备份文件夹。请确认系统文件管理器可用，且应用数据文件夹可以访问，再试一次。",
    },
  },
  en: {
    title: "Local snapshots",
    desc: "Snapshots stay on this device. You can see what changes before you restore one.",
    state: "State file",
    cache: "Cache",
    snapshots: "Snapshots",
    revision: "Revision",
    none: "None",
    loading: "Reading the storage status…",
    healthFailed: "Could not read the storage status.",
    retry: "Read again",
    corrupt: "An unreadable state file was found earlier and set aside in the data folder.",
    create: "Create snapshot now",
    creating: "Creating…",
    created: "Snapshot created.",
    openFolder: "Open backups folder",
    openingFolder: "Opening…",
    folderOpened: "Backups folder opened.",
    manage: "Manage and restore",
    actions: "Snapshot backups",
    actionsDesc: "One is saved automatically each day. The last 5 are kept.",
    maintenance: "Maintenance and diagnostics",
    maintenanceDesc: "Removes cached responses unused for 30 days and temp files left by interrupted writes. Your data is not touched.",
    compact: "Compact cache and temp files",
    compacting: "Compacting…",
    compacted: (size, files) => `Freed ${size}. Files removed: ${files}.`,
    compactedNone: "Nothing to clean up.",
    compactFailed: "Could not compact the storage. Try again.",
    diagnostics: "Copy redacted diagnostics",
    diagnosing: "Copying…",
    diagnosed: "Diagnostics copied. Credentials and paths are removed, but give the report a quick look before you post it publicly.",
    diagnosticsFailed: "Could not create the diagnostics report. Try again.",
    clipboardFailed: "Could not write to the clipboard. Press the button again.",
    restored: "Snapshot restored. Reloading…",
    webTitle: "Automatic snapshots are a desktop app feature",
    webDesc: "In the browser, export a JSON file as your backup and import it when you need it.",
    webAction: "Go to export and import",
    doctor: "Backup Doctor",
    doctorDesc: "Check a JSON backup before you import it: damaged and duplicate projects are repaired and suspected keys are masked. The file stays on this device.",
    doctorAction: "Check a backup file",
    doctorImported: "Repaired backup imported. You can bring back the data from before the import further down this page.",
    error: {
      list: "Could not read the list of snapshots. Try again.",
      noState: "There is no saved data to back up yet.",
      notFound: "This snapshot no longer exists. Choose another one.",
      damaged: "This snapshot is damaged or not supported, so it cannot be restored. Your current data is unchanged.",
      create: "Could not create the snapshot. Try again.",
      restore: "Could not restore the snapshot. Your current data is unchanged.",
      sensitive:
        "Snapshot stopped: the saved data contains a filled-in credential field, such as an API key or GitHub token. Your data is unchanged. Clear the saved credential in Settings, then try again.",
      tooLarge:
        "Could not finish the backup: the snapshot would exceed the 64 MB limit. Your data is unchanged. Remove large notes or imported content you no longer need, then try again.",
      linkRefused:
        "Could not reach the backups folder: the folder or a file in it is a symbolic link or junction, which the desktop app never follows. Your data is unchanged. Move the app data folder to a regular folder, or remove the link, then try again.",
      unsupported:
        "This snapshot uses a format this desktop version does not support, so it cannot be restored. Your current data is unchanged. Update Asterism Desktop, or choose another snapshot.",
      io: "Could not read or write the backups folder. The folder may be read-only, the disk may be full, or another program may be holding a file. Your data is unchanged. Check folder permissions and free disk space, then try again.",
      invalidId:
        "That snapshot ID is not valid, so the action was refused. Your data is unchanged. Close the snapshot dialog, refresh the list, and choose a snapshot again.",
      unavailable:
        "Snapshots and desktop backups need the desktop app. Open Asterism Desktop to use them, or export a JSON backup in the browser.",
      folder:
        "Could not open the backups folder. Check that the system file manager is available and the app data folder is accessible, then try again.",
    },
  },
  ja: {
    title: "ローカルスナップショット",
    desc: "スナップショットはこの端末だけに保存されます。復元の前に変更内容を確認できます。",
    state: "状態ファイル",
    cache: "キャッシュ",
    snapshots: "スナップショット",
    revision: "リビジョン",
    none: "なし",
    loading: "ストレージの状態を読み込んでいます…",
    healthFailed: "ストレージの状態を読み込めませんでした。",
    retry: "再読み込み",
    corrupt: "以前に読み込めない状態ファイルが見つかり、データフォルダに別途保管されています。",
    create: "今すぐスナップショットを作成",
    creating: "作成中…",
    created: "スナップショットを作成しました。",
    openFolder: "バックアップフォルダを開く",
    openingFolder: "開いています…",
    folderOpened: "バックアップフォルダを開きました。",
    manage: "バックアップの管理と復元",
    actions: "スナップショットのバックアップ",
    actionsDesc: "1 日 1 回自動で保存し、直近 5 件を保持します。",
    maintenance: "メンテナンスと診断",
    maintenanceDesc: "30 日以上使われていないキャッシュと、中断された書き込みの一時ファイルを削除します。データには影響しません。",
    compact: "キャッシュと一時ファイルを圧縮",
    compacting: "圧縮中…",
    compacted: (size, files) => `${size} を解放し、${files} 個のファイルを削除しました。`,
    compactedNone: "削除が必要なファイルはありません。",
    compactFailed: "ストレージを圧縮できませんでした。もう一度お試しください。",
    diagnostics: "匿名化した診断レポートをコピー",
    diagnosing: "コピー中…",
    diagnosed: "診断レポートをコピーしました。認証情報とパスは削除済みですが、公開する前に内容を確認してください。",
    diagnosticsFailed: "診断レポートを作成できませんでした。もう一度お試しください。",
    clipboardFailed: "クリップボードに書き込めませんでした。もう一度ボタンを押してください。",
    restored: "スナップショットを復元しました。再読み込みしています…",
    webTitle: "自動スナップショットはデスクトップ版専用の機能です",
    webDesc: "ブラウザでは JSON ファイルを書き出してバックアップし、必要なときに読み込んでください。",
    webAction: "書き出しと読み込みへ移動",
    doctor: "バックアップの検査と修復",
    doctorDesc: "読み込む前に JSON バックアップを検査します。破損や重複を修復し、キーと思われる値を伏せます。ファイルはこの端末から出ません。",
    doctorAction: "バックアップを検査",
    doctorImported: "修復したバックアップを読み込みました。読み込み前のデータは、このページの下部から復元できます。",
    error: {
      list: "スナップショットの一覧を読み込めませんでした。もう一度お試しください。",
      noState: "バックアップできる保存済みデータがまだありません。",
      notFound: "このスナップショットはもうありません。別のものを選んでください。",
      damaged: "このスナップショットは破損しているか未対応のため、復元できません。現在のデータは変更されていません。",
      create: "スナップショットを作成できませんでした。もう一度お試しください。",
      restore: "スナップショットを復元できませんでした。現在のデータは変更されていません。",
      sensitive: "スナップショットの作成を停止しました。保存データに API キーや GitHub トークンなど、値が入った認証情報フィールドがあります。データは変更されていません。設定で保存済みの認証情報を消去してから、もう一度お試しください。",
      tooLarge: "バックアップを完了できませんでした。スナップショットが上限の 64 MB を超えています。データは変更されていません。不要な大きなメモや読み込んだ内容を削除してから、もう一度お試しください。",
      linkRefused: "バックアップフォルダにアクセスできません。フォルダまたはその中のファイルがシンボリックリンクやジャンクションになっており、デスクトップ版はリンクをたどりません。データは変更されていません。アプリのデータフォルダを通常のフォルダに移すか、リンクを外してからもう一度お試しください。",
      unsupported: "このスナップショットは現在のデスクトップ版が対応していない形式のため、復元できません。現在のデータは変更されていません。Asterism Desktop を更新するか、別のスナップショットを選んでください。",
      io: "バックアップフォルダを読み書きできませんでした。権限不足、ディスク容量の不足、または別のプログラムによるファイルの使用が考えられます。データは変更されていません。フォルダの書き込み権限と空き容量を確認してから、もう一度お試しください。",
      invalidId: "スナップショット ID が正しくないため、操作を拒否しました。データは変更されていません。スナップショットの画面を閉じて一覧を整理し、もう一度選んでください。",
      unavailable: "スナップショットとデスクトップのバックアップはデスクトップ版専用です。Asterism Desktop で操作するか、ブラウザでは JSON バックアップを書き出してください。",
      folder: "バックアップフォルダを開けませんでした。システムのファイルマネージャーが使えることと、アプリのデータフォルダにアクセスできることを確認してから、もう一度お試しください。",
    },
  },
  ko: {
    title: "로컬 스냅샷",
    desc: "스냅샷은 이 기기에만 저장됩니다. 복원하기 전에 변경 내용을 확인할 수 있습니다.",
    state: "상태 파일",
    cache: "캐시",
    snapshots: "스냅샷",
    revision: "리비전",
    none: "없음",
    loading: "저장소 상태를 읽는 중…",
    healthFailed: "저장소 상태를 읽지 못했습니다.",
    retry: "다시 읽기",
    corrupt: "이전에 읽을 수 없는 상태 파일이 발견되어 데이터 폴더에 따로 보관했습니다.",
    create: "지금 스냅샷 만들기",
    creating: "만드는 중…",
    created: "스냅샷을 만들었습니다.",
    openFolder: "백업 폴더 열기",
    openingFolder: "여는 중…",
    folderOpened: "백업 폴더를 열었습니다.",
    manage: "백업 관리 및 복원",
    actions: "스냅샷 백업",
    actionsDesc: "하루에 한 번 자동으로 저장하고 최근 5개를 보관합니다.",
    maintenance: "유지 관리 및 진단",
    maintenanceDesc: "30일 동안 사용하지 않은 캐시와 중단된 쓰기가 남긴 임시 파일을 삭제합니다. 데이터에는 영향이 없습니다.",
    compact: "캐시 및 임시 파일 압축",
    compacting: "압축 중…",
    compacted: (size, files) => `${size}를 확보하고 파일 ${files}개를 삭제했습니다.`,
    compactedNone: "정리할 파일이 없습니다.",
    compactFailed: "저장 공간을 압축하지 못했습니다. 다시 시도하세요.",
    diagnostics: "민감 정보를 제거한 진단 보고서 복사",
    diagnosing: "복사 중…",
    diagnosed: "진단 보고서를 복사했습니다. 자격 증명과 경로는 제거되었지만 공개하기 전에 한 번 확인하세요.",
    diagnosticsFailed: "진단 보고서를 만들지 못했습니다. 다시 시도하세요.",
    clipboardFailed: "클립보드에 쓰지 못했습니다. 버튼을 다시 누르세요.",
    restored: "스냅샷을 복원했습니다. 다시 불러오는 중…",
    webTitle: "자동 스냅샷은 데스크톱 앱 전용 기능입니다",
    webDesc: "브라우저에서는 JSON 파일로 내보내 백업하고 필요할 때 가져오세요.",
    webAction: "내보내기 및 가져오기로 이동",
    doctor: "백업 파일 검사 및 복구",
    doctorDesc: "가져오기 전에 JSON 백업을 검사합니다. 손상되거나 중복된 프로젝트를 복구하고 의심스러운 키를 가립니다. 파일은 이 기기를 벗어나지 않습니다.",
    doctorAction: "백업 파일 검사",
    doctorImported: "복구한 백업을 가져왔습니다. 가져오기 전의 데이터는 이 페이지 아래쪽에서 되돌릴 수 있습니다.",
    error: {
      list: "스냅샷 목록을 읽지 못했습니다. 다시 시도하세요.",
      noState: "아직 백업할 저장된 데이터가 없습니다.",
      notFound: "이 스냅샷은 더 이상 없습니다. 다른 스냅샷을 선택하세요.",
      damaged: "이 스냅샷은 손상되었거나 지원되지 않아 복원할 수 없습니다. 현재 데이터는 그대로입니다.",
      create: "스냅샷을 만들지 못했습니다. 다시 시도하세요.",
      restore: "스냅샷을 복원하지 못했습니다. 현재 데이터는 그대로입니다.",
      sensitive: "스냅샷 만들기를 멈췄습니다. 저장된 데이터에 API 키나 GitHub 토큰처럼 값이 채워진 자격 증명 필드가 있습니다. 데이터는 바뀌지 않았습니다. 설정에서 저장된 자격 증명을 지운 뒤 다시 시도하세요.",
      tooLarge: "백업을 마치지 못했습니다. 스냅샷이 64 MB 한도를 넘습니다. 데이터는 바뀌지 않았습니다. 필요 없는 큰 메모나 가져온 내용을 지운 뒤 다시 시도하세요.",
      linkRefused: "백업 폴더에 접근하지 못했습니다. 폴더나 그 안의 파일이 심볼릭 링크 또는 정션이라서 데스크톱 앱이 링크를 따라가지 않습니다. 데이터는 바뀌지 않았습니다. 앱 데이터 폴더를 일반 폴더로 옮기거나 링크를 제거한 뒤 다시 시도하세요.",
      unsupported: "이 스냅샷은 현재 데스크톱 버전이 지원하지 않는 형식이라 복원할 수 없습니다. 현재 데이터는 바뀌지 않았습니다. Asterism Desktop을 업데이트하거나 다른 스냅샷을 선택하세요.",
      io: "백업 폴더를 읽거나 쓰지 못했습니다. 권한이 부족하거나 디스크가 가득 찼거나 다른 프로그램이 파일을 쓰고 있을 수 있습니다. 데이터는 바뀌지 않았습니다. 폴더 쓰기 권한과 남은 디스크 공간을 확인한 뒤 다시 시도하세요.",
      invalidId: "스냅샷 ID가 올바르지 않아 작업을 거부했습니다. 데이터는 바뀌지 않았습니다. 스냅샷 창을 닫고 목록을 새로 고친 뒤 다시 선택하세요.",
      unavailable: "스냅샷과 데스크톱 백업은 데스크톱 앱에서만 쓸 수 있습니다. Asterism Desktop에서 사용하거나 브라우저에서는 JSON 백업을 내보내세요.",
      folder: "백업 폴더를 열지 못했습니다. 시스템 파일 관리자를 쓸 수 있고 앱 데이터 폴더에 접근할 수 있는지 확인한 뒤 다시 시도하세요.",
    },
  },
};

export function backupSectionTitle(locale: SupportedLocale): string {
  return COPY[locale].title;
}

function formatBytes(bytes: number, locale: SupportedLocale): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = Math.max(0, bytes);
  let unit = 0;
  // Rounding can reach the next unit: 1048575 bytes are 1 MB, not 1024 KB.
  while (unit < units.length - 1 && Math.round(value * 10) / 10 >= 1024) {
    value /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} ${units[unit]}`;
}

/**
 * The text for a `backup_*` code. The native message is in English and names no path, but it is
 * never shown: every code gets its own explanation and next step.
 */
function errorText(copy: SectionCopy, action: "create" | "restore" | "folder", code: string): string {
  switch (code) {
    case "backup_no_state":
      return copy.error.noState;
    case "backup_not_found":
      return copy.error.notFound;
    case "backup_sensitive_data":
      return copy.error.sensitive;
    case "backup_too_large":
      return copy.error.tooLarge;
    case "backup_link_refused":
      return copy.error.linkRefused;
    case "backup_invalid_id":
      return copy.error.invalidId;
    case "backup_unsupported":
      return copy.error.unsupported;
    case "backup_io":
      return copy.error.io;
    case "backup_unavailable":
      return copy.error.unavailable;
    case "backup_invalid_data":
      return action === "restore" ? copy.error.damaged : copy.error.create;
    default:
      return copy.error[action];
  }
}

interface BackupSectionProps {
  state: AsterismState;
  locale: SupportedLocale;
  onImportJson: ImportJson;
}

export function BackupSection(props: BackupSectionProps) {
  return isTauriRuntime() ? <DesktopBackups {...props} /> : <WebBackups {...props} />;
}

/** Checks and repairs a JSON backup; the dialog and its engine load on the first opening. */
function BackupDoctorRow({ state, locale, onImportJson }: BackupSectionProps) {
  const copy = COPY[locale];
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  return (
    <SettingsRow label={copy.doctor} desc={copy.doctorDesc} control="fit" testId="backup-doctor">
      <div className="settings-actions">
        <button
          type="button"
          data-testid="backup-doctor-open"
          aria-haspopup="dialog"
          onClick={() => {
            setStatus(null);
            setOpen(true);
          }}
          className="btn-secondary"
        >
          <Stethoscope size={14} weight="regular" aria-hidden />
          {copy.doctorAction}
        </button>
      </div>
      <StatusLine status={status} testId="backup-doctor-status" />
      {open && (
        <AppErrorBoundary locale={locale} onClose={() => setOpen(false)}>
          <Suspense fallback={null}>
            <BackupDoctorHost
              state={state}
              locale={locale}
              onImportJson={onImportJson}
              onImported={() => {
                setOpen(false);
                setStatus({ kind: "ok", text: copy.doctorImported });
              }}
              onClose={() => setOpen(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}
    </SettingsRow>
  );
}

function WebBackups(props: BackupSectionProps) {
  const { locale } = props;
  const copy = COPY[locale];
  const goToData = () => {
    const target = document.getElementById(sectionAnchorId("data"));
    target?.focus({ preventScroll: true });
    // The row itself: other tools stand above it in that section.
    const row = document.getElementById("settings-data-backup") ?? target;
    row?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };
  return (
    <SettingsGroup title={copy.title}>
      <SettingsRow label={copy.webTitle} desc={copy.webDesc} control="fit" testId="backup-web">
        <div className="settings-actions">
          <button
            type="button"
            data-testid="backup-go-to-data"
            onClick={goToData}
            className="btn-secondary"
          >
            <ArrowDown size={14} weight="regular" aria-hidden />
            {copy.webAction}
          </button>
        </div>
      </SettingsRow>
      <BackupDoctorRow {...props} />
    </SettingsGroup>
  );
}

/** Cached responses unused for this long are removed. */
const COMPACT_MAX_AGE_DAYS = 30;

type Status = { kind: "ok" | "error"; text: string };

function StatusLine({ status, testId }: { status: Status | null; testId: string }) {
  return (
    <div role="status" aria-live="polite" data-testid={testId}>
      {status && (
        <p
          className="m-0 mt-1.5 text-[12px] leading-[1.5] sm:text-right"
          style={{ color: status.kind === "error" ? "var(--status-danger)" : "var(--ink-secondary)" }}
        >
          {status.text}
        </p>
      )}
    </div>
  );
}

function DesktopBackups(props: BackupSectionProps) {
  const { state, locale } = props;
  const copy = COPY[locale];
  // `undefined` while reading, `null` when the shell could not answer.
  const [health, setHealth] = useState<DesktopStorageHealth | null | undefined>(undefined);
  const [snapshots, setSnapshots] = useState<DesktopStateBackup[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"create" | "open" | "compact" | "diagnose" | "folder" | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [maintenance, setMaintenance] = useState<Status | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const mounted = useRef(true);
  /** A report the clipboard refused. */
  const pendingReport = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const readHealth = useCallback(async () => {
    const next = await getDesktopStorageHealth();
    if (mounted.current) setHealth(next);
  }, []);

  useEffect(() => {
    mounted.current = true;
    void readHealth();
    return () => {
      mounted.current = false;
    };
  }, [readHealth]);

  /** Returns the error to show, or null after a success. */
  const createSnapshot = async (): Promise<string | null> => {
    await flushAutosave();
    const result = await createDesktopStateBackup();
    if (!result.ok) return errorText(copy, "create", result.code);
    await readHealth();
    return null;
  };

  const handleCreate = async () => {
    if (busy) return;
    setBusy("create");
    setStatus(null);
    const error = await createSnapshot();
    setBusy(null);
    setStatus(error ? { kind: "error", text: error } : { kind: "ok", text: copy.created });
  };

  const handleOpen = async () => {
    if (busy) return;
    setBusy("open");
    setStatus(null);
    setModalError(null);
    // Listed first, so the dialog does not claim for a moment that there are no snapshots.
    const [list] = await Promise.all([
      listDesktopStateBackups(),
      BackupRestoreModal.preload().catch(() => {}),
    ]);
    setBusy(null);
    if (!list) {
      setStatus({ kind: "error", text: copy.error.list });
      return;
    }
    setSnapshots(list);
    setOpen(true);
  };

  const refreshList = async () => {
    const list = await listDesktopStateBackups();
    if (list) setSnapshots(list);
    return list !== null;
  };

  const handleOpenFolder = async () => {
    if (busy) return;
    setBusy("folder");
    setStatus(null);
    const result = await openDesktopBackupsFolder();
    setBusy(null);
    setStatus(
      result.ok
        ? { kind: "ok", text: copy.folderOpened }
        : { kind: "error", text: errorText(copy, "folder", result.code) },
    );
  };

  const handleModalCreate = async () => {
    setModalError(null);
    const error = await createSnapshot();
    if (error) setModalError(error);
    else if (!(await refreshList())) setModalError(copy.error.list);
  };

  const handleInspect = async (id: string) => {
    const content = await readDesktopStateBackup(id);
    if (!content.ok) throw new Error(content.code);
    return previewRestore(stateRef.current, content.state, locale);
  };

  const handleRestore = async (id: string) => {
    setModalError(null);
    // The native side snapshots the saved state first; it must include the latest changes.
    await flushAutosave();
    const result = await restoreDesktopStateBackup(id);
    if (!result.ok) {
      setModalError(errorText(copy, "restore", result.code));
      await refreshList();
      return;
    }
    setOpen(false);
    setStatus({ kind: "ok", text: copy.restored });
    reloadAfterRestore();
  };

  const handleCompact = async () => {
    if (busy) return;
    setBusy("compact");
    setMaintenance(null);
    const report = await compactStorage(COMPACT_MAX_AGE_DAYS);
    // Also after a failure, which may have removed some files.
    await readHealth();
    setBusy(null);
    if (!report) {
      setMaintenance({ kind: "error", text: copy.compactFailed });
      return;
    }
    const files = report.removedCacheFiles + report.removedTempFiles + report.prunedBackupFiles;
    setMaintenance({
      kind: "ok",
      text:
        files > 0
          ? copy.compacted(formatBytes(report.freedBytes, locale), files.toLocaleString(locale))
          : copy.compactedNone,
    });
  };

  const handleDiagnostics = async () => {
    if (busy) return;
    setBusy("diagnose");
    setMaintenance(null);
    // WebKit may refuse a write that comes after a native call. The next click then writes the
    // same report first, while the click still counts as the user's.
    let text = pendingReport.current;
    pendingReport.current = null;
    if (text === null) {
      const report = await exportDesktopDiagnosticsReport();
      text = report && JSON.stringify(report, null, 2);
    }
    let next: Status = { kind: "error", text: copy.diagnosticsFailed };
    if (text !== null) {
      try {
        const result = await shareOrCopyText(text);
        if (result === "cancelled") {
          setBusy(null);
          return;
        }
        next = { kind: "ok", text: result === "shared" ? t(locale, "mobile.share.done") : copy.diagnosed };
      } catch {
        pendingReport.current = text;
        next = { kind: "error", text: copy.clipboardFailed };
      }
    }
    setBusy(null);
    setMaintenance(next);
  };

  // Without a value while reading, so the figures arrive in the place that is kept for them.
  const metrics: Array<{ id: string; label: string; value?: string; detail?: string }> = [
    {
      id: "state",
      label: copy.state,
      value: health ? (health.stateExists ? formatBytes(health.stateBytes, locale) : copy.none) : undefined,
    },
    {
      id: "cache",
      label: copy.cache,
      value: health ? formatBytes(health.cacheTotalBytes, locale) : undefined,
    },
    {
      id: "snapshots",
      label: copy.snapshots,
      value: health ? `${health.backupCount} / ${health.maxBackups}` : undefined,
      detail: health?.backupCount ? formatBytes(health.backupTotalBytes, locale) : undefined,
    },
    {
      id: "revision",
      label: copy.revision,
      value: health ? String(health.stateRevision ?? copy.none) : undefined,
    },
  ];

  return (
    <>
      <SettingsGroup title={copy.title} desc={copy.desc}>
        <div className="px-4 py-3" data-testid="storage-health" aria-busy={health === undefined}>
          {health !== null ? (
            <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
              {metrics.map(({ id, label, value, detail }) => (
                <div key={id} className="min-w-0" data-testid={`storage-health-${id}`}>
                  <dt className="text-[12px] text-[var(--ink-muted)]">{label}</dt>
                  <dd className="tabular m-0 mt-0.5 min-h-5 text-[13px] font-medium">
                    {value ?? (
                      <span aria-hidden className="skeleton-line inline-block w-14 align-middle" />
                    )}
                    {detail && (
                      <span className="ml-1.5 text-[12px] font-normal text-[var(--ink-muted)]">{detail}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--ink-muted)]">
              <span>{copy.healthFailed}</span>
              <button
                type="button"
                data-testid="storage-health-retry"
                onClick={() => void readHealth()}
                className="btn-secondary"
              >
                {copy.retry}
              </button>
            </div>
          )}
          {health === undefined && <span className="sr-only">{copy.loading}</span>}
          {health?.hasCorruptState && (
            <p
              data-testid="storage-health-corrupt"
              className="m-0 mt-3 flex items-start gap-1.5 text-[12px] leading-[1.5] text-[var(--ink-secondary)]"
            >
              <Warning size={14} aria-hidden className="mt-0.5 shrink-0 text-[var(--status-warn)]" />
              <span className="min-w-0">{copy.corrupt}</span>
            </p>
          )}
        </div>

        <SettingsRow label={copy.actions} desc={copy.actionsDesc} control="fit">
          <div className="settings-actions">
            <button
              type="button"
              data-testid="backup-create"
              // Not `disabled`, which would drop the keyboard focus.
              aria-disabled={busy !== null || undefined}
              onClick={() => void handleCreate()}
              className="btn-secondary"
            >
              <Archive size={14} weight="regular" aria-hidden />
              {busy === "create" ? copy.creating : copy.create}
            </button>
            <button
              type="button"
              data-testid="backup-manage"
              aria-disabled={busy !== null || undefined}
              aria-haspopup="dialog"
              onClick={() => void handleOpen()}
              className="btn-secondary"
            >
              <ClockCounterClockwise size={14} weight="regular" aria-hidden />
              {copy.manage}
            </button>
            {!mobilePlatform() && (
              <button
                type="button"
                data-testid="backup-open-folder"
                aria-disabled={busy !== null || undefined}
                onClick={() => void handleOpenFolder()}
                className="btn-secondary"
              >
                <FolderOpen size={14} weight="regular" aria-hidden />
                {busy === "folder" ? copy.openingFolder : copy.openFolder}
              </button>
            )}
          </div>
          <StatusLine status={status} testId="backup-status" />
        </SettingsRow>

        <BackupDoctorRow {...props} />

        <SettingsRow label={copy.maintenance} desc={copy.maintenanceDesc} control="fit">
          <div className="settings-actions">
            <button
              type="button"
              data-testid="storage-compact"
              aria-disabled={busy !== null || undefined}
              onClick={() => void handleCompact()}
              className="btn-secondary"
            >
              <Broom size={14} weight="regular" aria-hidden />
              {busy === "compact" ? copy.compacting : copy.compact}
            </button>
            <button
              type="button"
              data-testid="diagnostics-copy"
              aria-disabled={busy !== null || undefined}
              onClick={() => void handleDiagnostics()}
              className="btn-secondary"
            >
              <Copy size={14} weight="regular" aria-hidden />
              {busy === "diagnose" ? copy.diagnosing : copy.diagnostics}
            </button>
          </div>
          <StatusLine status={maintenance} testId="maintenance-status" />
        </SettingsRow>
      </SettingsGroup>

      {open && (
        <Suspense fallback={null}>
          <BackupRestoreModal
            open
            snapshots={snapshots}
            errorMessage={modalError}
            locale={locale}
            onCreateSnapshot={handleModalCreate}
            onInspectSnapshot={handleInspect}
            onRestoreSnapshot={handleRestore}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
