import type { SupportedLocale } from "@asterism/core";

/** Texts of the builder. Names of conditions, problems and matches come from core. */
export interface SmartCollectionStrings {
  createTitle: string;
  editTitle: string;
  intro: string;
  name: string;
  namePlaceholder: string;
  nameInvalid: string;
  limit: string;
  about: string;
  health: string;
  mine: string;
  valuesHint: string;
  any: string;
  starsUnit: string;
  daysUnit: string;
  noLists: string;
  preview: string;
  noMatch: string;
  more: (count: string) => string;
  leftOut: string;
  /** `alone` repositories miss only this condition; null when that says nothing new. */
  reason: (condition: string, missed: string, alone: string | null) => string;
  noData: (count: string) => string;
  stored: string;
  create: string;
  save: string;
}

export const SMART_COLLECTION_STRINGS: Record<SupportedLocale, SmartCollectionStrings> = {
  "zh-TW": {
    createTitle: "新增智慧清單",
    editTitle: "編輯智慧清單",
    intro: "設定規則後，符合的專案會自動出現在清單中。你的自訂清單不會有任何變動。",
    name: "名稱",
    namePlaceholder: "例如：活躍的 Rust 工具",
    nameInvalid: "名稱不能空白，也不能與現有的智慧清單重複。",
    limit: "智慧清單的數量已達上限，請先刪除一個。",
    about: "專案內容",
    health: "熱門與活躍程度",
    mine: "我的整理",
    valuesHint: "多個值以逗號分隔。所有填寫的條件都必須符合，留空的條件不列入判斷。",
    any: "不限",
    starsUnit: "例如 1000",
    daysUnit: "例如 90",
    noLists: "還沒有自訂清單。",
    preview: "符合的專案",
    noMatch: "目前沒有專案符合這些規則。",
    more: (count) => `還有 ${count} 個`,
    leftOut: "未符合的原因",
    reason: (condition, missed, alone) =>
      `${condition}：${missed} 個${alone ? `，其中 ${alone} 個只差這一項` : ""}`,
    noData: (count) => `${count} 個沒有資料`,
    stored: "只存在這個瀏覽器，不包含在備份中。",
    create: "建立",
    save: "儲存",
  },
  "zh-CN": {
    createTitle: "新建智能清单",
    editTitle: "编辑智能清单",
    intro: "设置规则后，符合的项目会自动出现在清单中。你的自定义清单不会有任何变动。",
    name: "名称",
    namePlaceholder: "例如：活跃的 Rust 工具",
    nameInvalid: "名称不能为空，也不能与现有的智能清单重复。",
    limit: "智能清单的数量已达上限，请先删除一个。",
    about: "项目内容",
    health: "热度与活跃程度",
    mine: "我的整理",
    valuesHint: "多个值用逗号分隔。所有填写的条件都必须符合，留空的条件不参与判断。",
    any: "不限",
    starsUnit: "例如 1000",
    daysUnit: "例如 90",
    noLists: "还没有自定义清单。",
    preview: "符合的项目",
    noMatch: "目前没有项目符合这些规则。",
    more: (count) => `还有 ${count} 个`,
    leftOut: "未符合的原因",
    reason: (condition, missed, alone) =>
      `${condition}：${missed} 个${alone ? `，其中 ${alone} 个只差这一项` : ""}`,
    noData: (count) => `${count} 个没有数据`,
    stored: "只保存在这个浏览器，不包含在备份中。",
    create: "创建",
    save: "保存",
  },
  en: {
    createTitle: "New smart collection",
    editTitle: "Edit smart collection",
    intro: "Repositories that match the rules join on their own. The lists you fill by hand stay as they are.",
    name: "Name",
    namePlaceholder: "For example: Active Rust tools",
    nameInvalid: "Enter a name that no other smart collection uses.",
    limit: "You have reached the maximum number of smart collections. Delete one to make room.",
    about: "Repository",
    health: "Popularity and activity",
    mine: "My notes and lists",
    valuesHint: "Separate values with commas. Every condition you fill in must hold; empty ones are ignored.",
    any: "Any",
    starsUnit: "e.g. 1000",
    daysUnit: "e.g. 90",
    noLists: "You have no lists of your own yet.",
    preview: "Matching repositories",
    noMatch: "No repository matches these rules yet.",
    more: (count) => `and ${count} more`,
    leftOut: "Why others are left out",
    reason: (condition, missed, alone) =>
      `${condition}: ${missed}${alone ? `, ${alone} for this reason alone` : ""}`,
    noData: (count) => `${count} without data`,
    stored: "Stored in this browser only and not part of backups.",
    create: "Create",
    save: "Save",
  },
  ja: {
    createTitle: "スマートコレクションを作成",
    editTitle: "スマートコレクションを編集",
    intro: "ルールに一致するリポジトリが自動で入ります。手動で作ったリストは変わりません。",
    name: "名前",
    namePlaceholder: "例：活発な Rust ツール",
    nameInvalid: "空欄や既存のスマートコレクションの名前は使えません。",
    limit: "スマートコレクションの上限に達しました。先に 1 つ削除してください。",
    about: "リポジトリの内容",
    health: "人気と活動状況",
    mine: "自分の整理",
    valuesHint: "複数の値はカンマで区切ります。入力した条件はすべて満たす必要があり、空欄は無視されます。",
    any: "指定なし",
    starsUnit: "例：1000",
    daysUnit: "例：90",
    noLists: "自分で作ったリストはまだありません。",
    preview: "一致するリポジトリ",
    noMatch: "ルールに一致するリポジトリはまだありません。",
    more: (count) => `ほか ${count} 件`,
    leftOut: "対象外になった理由",
    reason: (condition, missed, alone) =>
      `${condition}：${missed} 件${alone ? `（うち ${alone} 件はこの条件のみ）` : ""}`,
    noData: (count) => `${count} 件はデータなし`,
    stored: "このブラウザーにのみ保存され、バックアップには含まれません。",
    create: "作成",
    save: "保存",
  },
  ko: {
    createTitle: "새 스마트 컬렉션",
    editTitle: "스마트 컬렉션 편집",
    intro: "규칙과 일치하는 저장소가 자동으로 들어옵니다. 직접 만든 목록은 그대로 유지됩니다.",
    name: "이름",
    namePlaceholder: "예: 활발한 Rust 도구",
    nameInvalid: "비어 있거나 다른 스마트 컬렉션이 쓰는 이름은 사용할 수 없습니다.",
    limit: "스마트 컬렉션 수가 한도에 도달했습니다. 먼저 하나를 삭제하세요.",
    about: "저장소 정보",
    health: "인기와 활동",
    mine: "내 정리",
    valuesHint: "여러 값은 쉼표로 구분하세요. 입력한 조건은 모두 충족해야 하며, 빈 조건은 무시됩니다.",
    any: "제한 없음",
    starsUnit: "예: 1000",
    daysUnit: "예: 90",
    noLists: "아직 직접 만든 목록이 없습니다.",
    preview: "일치하는 저장소",
    noMatch: "아직 규칙과 일치하는 저장소가 없습니다.",
    more: (count) => `외 ${count}개`,
    leftOut: "제외된 이유",
    reason: (condition, missed, alone) =>
      `${condition}: ${missed}개${alone ? `, 이 조건만 맞지 않는 저장소 ${alone}개` : ""}`,
    noData: (count) => `${count}개는 데이터 없음`,
    stored: "이 브라우저에만 저장되며 백업에는 포함되지 않습니다.",
    create: "만들기",
    save: "저장",
  },
};
