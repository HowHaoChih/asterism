import type { GistSyncChange, GistSyncEffect, GistSyncSection, SupportedLocale } from "@asterism/core";
import type { GistStudioMode } from "../store/gistStudio";

/** Copy of the Gist sync dialog. It loads with the dialog; errors shared with Settings live there. */
export interface GistSyncStrings {
  title: string;
  close: string;
  cancel: string;
  done: string;
  intro: string;
  signInTitle: string;
  signIn: string;
  openGithub: string;
  included: string;
  sections: Record<GistSyncSection, string>;
  createTitle: string;
  createHint: string;
  create: string;
  creating: string;
  existingTitle: string;
  reference: string;
  referenceHint: string;
  invalidReference: string;
  check: string;
  linked: string;
  copyId: string;
  copied: string;
  copyFailed: string;
  unlink: string;
  unlinkQuestion: string;
  unlinkHint: string;
  unlinked: string;
  comparing: string;
  compareAgain: string;
  otherGist: string;
  compareTitle: string;
  gistDate: (time: string) => string;
  identical: string;
  section: string;
  changes: Record<GistSyncChange, string>;
  conflictHint: string;
  differences: (count: number) => string;
  more: (count: number) => string;
  direction: string;
  recommended: string;
  modes: Record<GistStudioMode, { label: string; hint: string; confirm: string; done: string }>;
  result: string;
  device: string;
  gist: string;
  effect: (effect: GistSyncEffect) => string;
  noEffect: string;
  risk: Record<GistStudioMode, (count: number) => string>;
  goal: string;
  acknowledge: string;
  leftOut: (count: number) => string;
  link: string;
  working: string;
  outdated: string;
  notWritable: string;
  localApplied: string;
  created: string;
  nextDevice: string;
  notStored: string;
}

export const GIST_SYNC_STRINGS: Record<SupportedLocale, GistSyncStrings> = {
  "zh-TW": {
    title: "Gist 同步",
    close: "關閉",
    cancel: "取消",
    done: "完成",
    intro: "把你的整理存進自己帳號的私有 Gist，再合併到其他裝置。資料仍以本機為主，沒有 Gist 也能照常使用。",
    signInTitle: "需要 GitHub Token",
    signIn:
      "請先在 GitHub 區塊設定 Token：classic token 勾選 gist scope，或在 fine-grained token 開啟 Gists 讀寫權限。Token 只留在這台裝置。",
    openGithub: "前往 GitHub 設定",
    included: "會同步的內容",
    sections: {
      notes: "筆記",
      tags: "標籤",
      decisions: "收錄與略過",
      collections: "自訂清單",
      smartCollections: "智慧清單",
      curationRules: "整理規則",
      savedViews: "已存檢視",
      readingQueue: "研讀清單",
      usageStatus: "使用階段",
      people: "追蹤人物",
      exemptions: "已忽略的人物",
      taste: "品味偏好",
      preferences: "介面偏好",
    },
    createTitle: "第一次使用",
    createHint: "以這台裝置的資料建立新的私有 Gist。",
    create: "建立私有 Gist",
    creating: "建立中…",
    existingTitle: "已經有同步用的 Gist",
    reference: "Gist ID 或網址",
    referenceHint: "先比對差異，確認前不會變更任何資料。",
    invalidReference: "這不是 Gist ID 或 gist.github.com 網址。",
    check: "檢查並比對",
    linked: "已綁定的 Gist",
    copyId: "複製 ID",
    copied: "已複製 Gist ID。",
    copyFailed: "無法複製，請手動選取 ID。",
    unlink: "解除綁定",
    unlinkQuestion: "要解除這台裝置與 Gist 的綁定嗎？",
    unlinkHint: "GitHub 上的 Gist 不會刪除，這台裝置的資料也會保留；自動備份會一併關閉。",
    unlinked: "已解除綁定。Gist 仍保留在 GitHub 上。",
    comparing: "正在比對這台裝置與 Gist…",
    compareAgain: "重新比對",
    otherGist: "換一個 Gist",
    compareTitle: "差異預覽",
    gistDate: (time) => `Gist 內容更新於 ${time}`,
    identical: "這台裝置與 Gist 的內容相同。",
    section: "類別",
    changes: { local_only: "只在本機", remote_only: "只在 Gist", changed: "有變更", conflict: "衝突" },
    conflictHint: "衝突表示兩邊都改過，或沒有上次同步的紀錄可以判斷。",
    differences: (count) => `查看 ${count} 個不同的項目`,
    more: (count) => `還有 ${count} 個`,
    direction: "同步方式",
    recommended: "建議",
    modes: {
      merge: {
        label: "安全合併",
        hint: "兩邊的內容都保留。同一則筆記兩邊都改過時，會接在一起。",
        confirm: "合併並同步",
        done: "已合併，這台裝置與 Gist 都是最新的。",
      },
      push: {
        label: "以本機覆寫 Gist",
        hint: "Gist 變成這台裝置的內容，本機不變。",
        confirm: "覆寫 Gist",
        done: "Gist 已更新為這台裝置的內容。",
      },
      pull: {
        label: "套用 Gist 的內容",
        hint: "兩邊不同時採用 Gist 的版本，只在本機的內容會保留。Gist 不變。",
        confirm: "套用到這台裝置",
        done: "已把 Gist 的內容套用到這台裝置。",
      },
    },
    result: "確認後的變化",
    device: "這台裝置",
    gist: "Gist",
    effect: ({ added, updated, removed }) => `新增 ${added}、更新 ${updated}、移除 ${removed}`,
    noEffect: "沒有變化",
    risk: {
      merge: (count) => `有 ${count} 則文字無法完整合併，其中一邊會被取代：`,
      push: (count) => `Gist 上有 ${count} 則這台裝置沒看過的筆記會被取代：`,
      pull: (count) => `這台裝置有 ${count} 則尚未備份的筆記會被取代：`,
    },
    goal: "研讀目標",
    acknowledge: "我了解上列內容會被取代，且無法復原。",
    leftOut: (count) => `有 ${count} 個項目超過這台裝置的清單上限，會留在 Gist，不會套用到這裡。`,
    link: "綁定這個 Gist",
    working: "同步中，請勿關閉…",
    outdated: "Gist 或這台裝置的資料在預覽後有變動，尚未同步任何內容。請看過新的差異再確認。",
    notWritable: "Token 讀得到這個 Gist，但 GitHub 拒絕寫入，Gist 沒有被更新。請確認 Gist 屬於你的帳號，且 Token 具備 Gist 寫入權限（gist scope 或 Gists 讀寫權限），再試一次。",
    localApplied: "合併結果已存在這台裝置，只差上傳到 Gist。",
    created: "已建立私有 Gist，並綁定這台裝置。",
    nextDevice: "在另一台裝置開啟 Gist 同步，貼上這個 ID 即可。",
    notStored: "瀏覽器沒有存下部分的研讀清單、智慧清單或介面偏好。請檢查儲存空間後再同步一次。",
  },
  "zh-CN": {
    title: "Gist 同步",
    close: "关闭",
    cancel: "取消",
    done: "完成",
    intro: "把你的整理存进自己账号的私有 Gist，再合并到其他设备。数据仍以本机为主，没有 Gist 也能照常使用。",
    signInTitle: "需要 GitHub Token",
    signIn:
      "请先在 GitHub 区块设置 Token：classic token 勾选 gist scope，或在 fine-grained token 开启 Gists 读写权限。Token 只留在这台设备。",
    openGithub: "前往 GitHub 设置",
    included: "会同步的内容",
    sections: {
      notes: "笔记",
      tags: "标签",
      decisions: "收录与略过",
      collections: "自定义清单",
      smartCollections: "智能清单",
      curationRules: "整理规则",
      savedViews: "已存视图",
      readingQueue: "研读清单",
      usageStatus: "使用阶段",
      people: "追踪人物",
      exemptions: "已忽略的人物",
      taste: "品味偏好",
      preferences: "界面偏好",
    },
    createTitle: "第一次使用",
    createHint: "以这台设备的数据创建新的私有 Gist。",
    create: "创建私有 Gist",
    creating: "创建中…",
    existingTitle: "已经有同步用的 Gist",
    reference: "Gist ID 或网址",
    referenceHint: "先比对差异，确认前不会更改任何数据。",
    invalidReference: "这不是 Gist ID 或 gist.github.com 网址。",
    check: "检查并比对",
    linked: "已绑定的 Gist",
    copyId: "复制 ID",
    copied: "已复制 Gist ID。",
    copyFailed: "无法复制，请手动选取 ID。",
    unlink: "解除绑定",
    unlinkQuestion: "要解除这台设备与 Gist 的绑定吗？",
    unlinkHint: "GitHub 上的 Gist 不会删除，这台设备的数据也会保留；自动备份会一并关闭。",
    unlinked: "已解除绑定。Gist 仍保留在 GitHub 上。",
    comparing: "正在比对这台设备与 Gist…",
    compareAgain: "重新比对",
    otherGist: "换一个 Gist",
    compareTitle: "差异预览",
    gistDate: (time) => `Gist 内容更新于 ${time}`,
    identical: "这台设备与 Gist 的内容相同。",
    section: "类别",
    changes: { local_only: "只在本机", remote_only: "只在 Gist", changed: "有更改", conflict: "冲突" },
    conflictHint: "冲突表示两边都改过，或没有上次同步的记录可以判断。",
    differences: (count) => `查看 ${count} 个不同的项目`,
    more: (count) => `还有 ${count} 个`,
    direction: "同步方式",
    recommended: "建议",
    modes: {
      merge: {
        label: "安全合并",
        hint: "两边的内容都保留。同一则笔记两边都改过时，会接在一起。",
        confirm: "合并并同步",
        done: "已合并，这台设备与 Gist 都是最新的。",
      },
      push: {
        label: "以本机覆盖 Gist",
        hint: "Gist 变成这台设备的内容，本机不变。",
        confirm: "覆盖 Gist",
        done: "Gist 已更新为这台设备的内容。",
      },
      pull: {
        label: "应用 Gist 的内容",
        hint: "两边不同时采用 Gist 的版本，只在本机的内容会保留。Gist 不变。",
        confirm: "应用到这台设备",
        done: "已把 Gist 的内容应用到这台设备。",
      },
    },
    result: "确认后的变化",
    device: "这台设备",
    gist: "Gist",
    effect: ({ added, updated, removed }) => `新增 ${added}、更新 ${updated}、移除 ${removed}`,
    noEffect: "没有变化",
    risk: {
      merge: (count) => `有 ${count} 则文字无法完整合并，其中一边会被取代：`,
      push: (count) => `Gist 上有 ${count} 则这台设备没看过的笔记会被取代：`,
      pull: (count) => `这台设备有 ${count} 则尚未备份的笔记会被取代：`,
    },
    goal: "研读目标",
    acknowledge: "我了解上列内容会被取代，且无法恢复。",
    leftOut: (count) => `有 ${count} 个项目超过这台设备的清单上限，会留在 Gist，不会应用到这里。`,
    link: "绑定这个 Gist",
    working: "同步中，请勿关闭…",
    outdated: "Gist 或这台设备的数据在预览后有变动，尚未同步任何内容。请看过新的差异再确认。",
    notWritable: "Token 能读取这个 Gist，但 GitHub 拒绝写入，Gist 没有被更新。请确认 Gist 属于你的账号，且 Token 具有 Gist 写入权限（gist scope 或 Gists 读写权限），再试一次。",
    localApplied: "合并结果已存在这台设备，只差上传到 Gist。",
    created: "已创建私有 Gist，并绑定这台设备。",
    nextDevice: "在另一台设备打开 Gist 同步，粘贴这个 ID 即可。",
    notStored: "浏览器没有存下部分的研读清单、智能清单或界面偏好。请检查存储空间后再同步一次。",
  },
  en: {
    title: "Gist sync",
    close: "Close",
    cancel: "Cancel",
    done: "Done",
    intro:
      "Keep your curation in a private Gist on your own account and merge it on your other devices. Your data stays on this device first, with or without a Gist.",
    signInTitle: "A GitHub token is needed",
    signIn:
      "Set a token in the GitHub section first: a classic token with the gist scope, or a fine-grained token with Gists read and write. The token stays on this device.",
    openGithub: "Go to GitHub settings",
    included: "What is synced",
    sections: {
      notes: "Notes",
      tags: "Tags",
      decisions: "Kept and skipped",
      collections: "My lists",
      smartCollections: "Smart collections",
      curationRules: "Curation rules",
      savedViews: "Saved views",
      readingQueue: "Reading queue",
      usageStatus: "Stage",
      people: "Tracked people",
      exemptions: "Ignored people",
      taste: "Taste",
      preferences: "Preferences",
    },
    createTitle: "First time here",
    createHint: "Creates a new private Gist with the data of this device.",
    create: "Create private Gist",
    creating: "Creating…",
    existingTitle: "You already have a sync Gist",
    reference: "Gist ID or URL",
    referenceHint: "Compares first. Nothing changes until you confirm.",
    invalidReference: "This is not a Gist ID or a gist.github.com URL.",
    check: "Check and compare",
    linked: "Linked Gist",
    copyId: "Copy ID",
    copied: "Gist ID copied.",
    copyFailed: "Could not copy. Select the ID yourself.",
    unlink: "Unlink",
    unlinkQuestion: "Unlink this device from the Gist?",
    unlinkHint:
      "The Gist on GitHub is not deleted, and the data on this device stays. Automatic backup is turned off.",
    unlinked: "Unlinked. The Gist is still on GitHub.",
    comparing: "Comparing this device with the Gist…",
    compareAgain: "Compare again",
    otherGist: "Use another Gist",
    compareTitle: "Differences",
    gistDate: (time) => `Gist content from ${time}`,
    identical: "This device and the Gist have the same content.",
    section: "Section",
    changes: { local_only: "Only here", remote_only: "Only in Gist", changed: "Changed", conflict: "Conflict" },
    conflictHint: "A conflict means both sides changed, or there is no earlier sync to compare with.",
    differences: (count) => `Show ${count} ${count === 1 ? "item that differs" : "items that differ"}`,
    more: (count) => `${count} more`,
    direction: "How to sync",
    recommended: "Recommended",
    modes: {
      merge: {
        label: "Safe merge",
        hint: "Keeps the content of both sides. A note changed on both is joined.",
        confirm: "Merge and sync",
        done: "Merged. This device and the Gist are up to date.",
      },
      push: {
        label: "Overwrite the Gist",
        hint: "The Gist gets the content of this device. This device stays as it is.",
        confirm: "Overwrite the Gist",
        done: "The Gist now has the content of this device.",
      },
      pull: {
        label: "Apply the Gist",
        hint: "Takes the Gist version where the two differ, and keeps what is only here. The Gist stays as it is.",
        confirm: "Apply to this device",
        done: "The content of the Gist is on this device.",
      },
    },
    result: "What will change",
    device: "This device",
    gist: "Gist",
    effect: ({ added, updated, removed }) => `${added} added, ${updated} updated, ${removed} removed`,
    noEffect: "No change",
    risk: {
      merge: (count) =>
        `${count} ${count === 1 ? "text does" : "texts do"} not fit together. One side will be replaced:`,
      push: (count) =>
        `${count} ${count === 1 ? "note" : "notes"} in the Gist that this device has never seen will be replaced:`,
      pull: (count) =>
        `${count} ${count === 1 ? "note" : "notes"} on this device that ${count === 1 ? "is" : "are"} not backed up will be replaced:`,
    },
    goal: "Research goal",
    acknowledge: "I understand that these will be replaced and cannot be restored.",
    leftOut: (count) =>
      `${count} ${count === 1 ? "item does" : "items do"} not fit in the lists of this device and will stay in the Gist only.`,
    link: "Link this Gist",
    working: "Syncing, keep this open…",
    outdated:
      "The Gist or this device changed after the preview, so nothing was synced. Check the new differences, then confirm.",
    notWritable:
      "The token can read this Gist but GitHub refused the write, so the Gist was not updated. Check that the Gist belongs to your account and that the token has Gist write access (gist scope or Gists read and write), then try again.",
    localApplied: "The merged data is saved on this device. Only the upload to the Gist is missing.",
    created: "Private Gist created and linked to this device.",
    nextDevice: "On another device, open Gist sync and paste this ID.",
    notStored:
      "The browser did not save part of the reading queue, smart collections or preferences. Check its storage, then sync again.",
  },
  ja: {
    title: "Gist 同期",
    close: "閉じる",
    cancel: "キャンセル",
    done: "完了",
    intro:
      "整理した内容を自分のアカウントの非公開 Gist に保存し、ほかの端末で統合できます。データは常にこの端末にあり、Gist がなくても使えます。",
    signInTitle: "GitHub トークンが必要です",
    signIn:
      "先に GitHub の項目でトークンを設定してください。classic token は gist スコープ、fine-grained token は Gists の読み書き権限が必要です。トークンはこの端末にだけ保存されます。",
    openGithub: "GitHub の設定へ",
    included: "同期する内容",
    sections: {
      notes: "メモ",
      tags: "タグ",
      decisions: "保存とスキップ",
      collections: "コレクション",
      smartCollections: "スマートコレクション",
      curationRules: "整理ルール",
      savedViews: "保存済みビュー",
      readingQueue: "読書キュー",
      usageStatus: "利用段階",
      people: "追跡中の人物",
      exemptions: "無視した人物",
      taste: "好み",
      preferences: "表示設定",
    },
    createTitle: "はじめて使う",
    createHint: "この端末のデータで新しい非公開 Gist を作成します。",
    create: "非公開 Gist を作成",
    creating: "作成中…",
    existingTitle: "同期用の Gist がある",
    reference: "Gist ID または URL",
    referenceHint: "まず差分を比べます。確認するまで何も変わりません。",
    invalidReference: "Gist ID または gist.github.com の URL ではありません。",
    check: "確認して比較",
    linked: "リンク中の Gist",
    copyId: "ID をコピー",
    copied: "Gist ID をコピーしました。",
    copyFailed: "コピーできませんでした。ID を選択してコピーしてください。",
    unlink: "リンクを解除",
    unlinkQuestion: "この端末と Gist のリンクを解除しますか？",
    unlinkHint:
      "GitHub 上の Gist は削除されず、この端末のデータも残ります。自動バックアップはオフになります。",
    unlinked: "リンクを解除しました。Gist は GitHub に残っています。",
    comparing: "この端末と Gist を比較しています…",
    compareAgain: "もう一度比較",
    otherGist: "別の Gist を使う",
    compareTitle: "差分のプレビュー",
    gistDate: (time) => `Gist の内容の更新日時：${time}`,
    identical: "この端末と Gist の内容は同じです。",
    section: "種類",
    changes: { local_only: "端末のみ", remote_only: "Gist のみ", changed: "変更", conflict: "競合" },
    conflictHint: "競合は、両方で変更されたか、前回の同期の記録がなく判断できない項目です。",
    differences: (count) => `異なる ${count} 件を表示`,
    more: (count) => `ほか ${count} 件`,
    direction: "同期の方法",
    recommended: "推奨",
    modes: {
      merge: {
        label: "安全に統合",
        hint: "両方の内容を残します。両方で変更したメモはつなげて残します。",
        confirm: "統合して同期",
        done: "統合しました。この端末も Gist も最新です。",
      },
      push: {
        label: "Gist を上書き",
        hint: "Gist をこの端末の内容にします。この端末は変わりません。",
        confirm: "Gist を上書き",
        done: "Gist をこの端末の内容に更新しました。",
      },
      pull: {
        label: "Gist の内容を適用",
        hint: "異なる項目は Gist の内容にし、この端末だけにある内容は残します。Gist は変わりません。",
        confirm: "この端末に適用",
        done: "Gist の内容をこの端末に適用しました。",
      },
    },
    result: "確定後の変化",
    device: "この端末",
    gist: "Gist",
    effect: ({ added, updated, removed }) => `追加 ${added}、更新 ${updated}、削除 ${removed}`,
    noEffect: "変化なし",
    risk: {
      merge: (count) => `${count} 件の文章は統合しきれず、片方が置き換わります：`,
      push: (count) => `この端末が受け取っていない Gist のメモ ${count} 件が置き換わります：`,
      pull: (count) => `バックアップしていないこの端末のメモ ${count} 件が置き換わります：`,
    },
    goal: "読書の目的",
    acknowledge: "上の内容が置き換わり、元に戻せないことを理解しました。",
    leftOut: (count) => `${count} 件はこの端末のリストの上限を超えるため、Gist にだけ残ります。`,
    link: "この Gist をリンク",
    working: "同期中です。閉じないでください…",
    outdated:
      "プレビューの後に Gist またはこの端末のデータが変わったため、何も同期していません。新しい差分を確認してください。",
    notWritable:
      "この Gist は読み取れますが、GitHub が書き込みを拒否したため Gist は更新されていません。Gist が自分のアカウントのもので、トークンに Gist の書き込み権限（gist スコープまたは Gists の読み書き）があるか確認して再試行してください。",
    localApplied: "統合した内容はこの端末に保存済みです。Gist へのアップロードだけが残っています。",
    created: "非公開 Gist を作成し、この端末とリンクしました。",
    nextDevice: "別の端末で Gist 同期を開き、この ID を貼り付けてください。",
    notStored:
      "読書キュー、スマートコレクション、表示設定の一部をブラウザに保存できませんでした。保存容量を確認して、もう一度同期してください。",
  },
  ko: {
    title: "Gist 동기화",
    close: "닫기",
    cancel: "취소",
    done: "완료",
    intro:
      "정리한 내용을 내 계정의 비공개 Gist에 저장하고 다른 기기에서 병합합니다. 데이터는 항상 이 기기에 있으며 Gist가 없어도 그대로 쓸 수 있습니다.",
    signInTitle: "GitHub 토큰이 필요합니다",
    signIn:
      "먼저 GitHub 항목에서 토큰을 설정하세요. classic token은 gist scope, fine-grained token은 Gists 읽기 및 쓰기 권한이 필요합니다. 토큰은 이 기기에만 남습니다.",
    openGithub: "GitHub 설정으로 이동",
    included: "동기화하는 내용",
    sections: {
      notes: "메모",
      tags: "태그",
      decisions: "보관 및 건너뜀",
      collections: "컬렉션",
      smartCollections: "스마트 컬렉션",
      curationRules: "정리 규칙",
      savedViews: "저장된 보기",
      readingQueue: "독서 큐",
      usageStatus: "사용 단계",
      people: "추적하는 인물",
      exemptions: "무시한 인물",
      taste: "취향",
      preferences: "환경설정",
    },
    createTitle: "처음 사용",
    createHint: "이 기기의 데이터로 새 비공개 Gist를 만듭니다.",
    create: "비공개 Gist 만들기",
    creating: "만드는 중…",
    existingTitle: "동기화용 Gist가 이미 있음",
    reference: "Gist ID 또는 URL",
    referenceHint: "먼저 비교합니다. 확인하기 전에는 아무것도 바뀌지 않습니다.",
    invalidReference: "Gist ID 또는 gist.github.com URL이 아닙니다.",
    check: "확인하고 비교",
    linked: "연결된 Gist",
    copyId: "ID 복사",
    copied: "Gist ID를 복사했습니다.",
    copyFailed: "복사하지 못했습니다. ID를 직접 선택하세요.",
    unlink: "연결 해제",
    unlinkQuestion: "이 기기와 Gist의 연결을 해제할까요?",
    unlinkHint: "GitHub의 Gist는 삭제되지 않고 이 기기의 데이터도 남습니다. 자동 백업은 꺼집니다.",
    unlinked: "연결을 해제했습니다. Gist는 GitHub에 남아 있습니다.",
    comparing: "이 기기와 Gist를 비교하는 중…",
    compareAgain: "다시 비교",
    otherGist: "다른 Gist 사용",
    compareTitle: "차이 미리보기",
    gistDate: (time) => `Gist 내용 업데이트: ${time}`,
    identical: "이 기기와 Gist의 내용이 같습니다.",
    section: "항목",
    changes: { local_only: "기기에만", remote_only: "Gist에만", changed: "변경", conflict: "충돌" },
    conflictHint: "충돌은 양쪽에서 모두 바뀌었거나, 비교할 이전 동기화 기록이 없는 항목입니다.",
    differences: (count) => `다른 항목 ${count}개 보기`,
    more: (count) => `${count}개 더`,
    direction: "동기화 방법",
    recommended: "권장",
    modes: {
      merge: {
        label: "안전 병합",
        hint: "양쪽 내용을 모두 유지합니다. 양쪽에서 바꾼 메모는 이어 붙입니다.",
        confirm: "병합하고 동기화",
        done: "병합했습니다. 이 기기와 Gist가 모두 최신입니다.",
      },
      push: {
        label: "Gist 덮어쓰기",
        hint: "Gist를 이 기기의 내용으로 바꿉니다. 이 기기는 그대로입니다.",
        confirm: "Gist 덮어쓰기",
        done: "Gist가 이 기기의 내용으로 바뀌었습니다.",
      },
      pull: {
        label: "Gist 내용 적용",
        hint: "서로 다르면 Gist의 내용을 쓰고, 이 기기에만 있는 내용은 유지합니다. Gist는 그대로입니다.",
        confirm: "이 기기에 적용",
        done: "Gist의 내용을 이 기기에 적용했습니다.",
      },
    },
    result: "확인하면 바뀌는 내용",
    device: "이 기기",
    gist: "Gist",
    effect: ({ added, updated, removed }) => `추가 ${added}, 업데이트 ${updated}, 삭제 ${removed}`,
    noEffect: "변경 없음",
    risk: {
      merge: (count) => `글 ${count}개는 다 합칠 수 없어 한쪽이 대체됩니다:`,
      push: (count) => `이 기기가 받은 적 없는 Gist의 메모 ${count}개가 대체됩니다:`,
      pull: (count) => `백업하지 않은 이 기기의 메모 ${count}개가 대체됩니다:`,
    },
    goal: "독서 목표",
    acknowledge: "위 내용이 대체되며 되돌릴 수 없음을 이해했습니다.",
    leftOut: (count) => `항목 ${count}개는 이 기기의 목록 한도를 넘어 Gist에만 남습니다.`,
    link: "이 Gist 연결",
    working: "동기화 중입니다. 닫지 마세요…",
    outdated:
      "미리보기 이후 Gist 또는 이 기기의 데이터가 바뀌어 아무것도 동기화하지 않았습니다. 새 차이를 확인하세요.",
    notWritable:
      "이 Gist는 읽을 수 있지만 GitHub가 쓰기를 거부해 Gist가 업데이트되지 않았습니다. Gist가 내 계정의 것이고 토큰에 Gist 쓰기 권한(gist 스코프 또는 Gists 읽기/쓰기)이 있는지 확인한 뒤 다시 시도하세요.",
    localApplied: "병합한 내용은 이 기기에 저장되었습니다. Gist 업로드만 남았습니다.",
    created: "비공개 Gist를 만들고 이 기기에 연결했습니다.",
    nextDevice: "다른 기기에서 Gist 동기화를 열고 이 ID를 붙여 넣으세요.",
    notStored:
      "독서 큐, 스마트 컬렉션 또는 환경설정의 일부가 브라우저에 저장되지 않았습니다. 저장 공간을 확인한 뒤 다시 동기화하세요.",
  },
};
