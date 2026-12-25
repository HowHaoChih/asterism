/** Smart Collections as the Library shows them. The texts of the builder load with the builder. */
import { evaluateSmartCollection, type SmartCollection, type SupportedLocale } from "@asterism/core";
import type { LibraryEntry } from "./model";

export interface SmartCollectionLabels {
  title: string;
  create: string;
  edit: string;
  delete: string;
  emptyBody: string;
  /** The browser refused to store the change. */
  notStored: string;
}

export const SMART_COLLECTION_LABELS: Record<SupportedLocale, SmartCollectionLabels> = {
  "zh-TW": {
    title: "智慧清單",
    create: "新增智慧清單",
    edit: "編輯規則",
    delete: "刪除智慧清單",
    emptyBody: "目前沒有專案符合規則。之後符合的專案會自動出現在這裡。",
    notStored: "瀏覽器無法儲存這項變更，關閉 Asterism 後就會消失。",
  },
  "zh-CN": {
    title: "智能清单",
    create: "新建智能清单",
    edit: "编辑规则",
    delete: "删除智能清单",
    emptyBody: "目前没有项目符合规则。之后符合的项目会自动出现在这里。",
    notStored: "浏览器无法保存这项更改，关闭 Asterism 后就会消失。",
  },
  en: {
    title: "Smart collections",
    create: "New smart collection",
    edit: "Edit rules",
    delete: "Delete smart collection",
    emptyBody: "No repository matches these rules yet. New matches appear here on their own.",
    notStored: "The browser could not store this change. It is lost when you close Asterism.",
  },
  ja: {
    title: "スマートコレクション",
    create: "スマートコレクションを作成",
    edit: "ルールを編集",
    delete: "スマートコレクションを削除",
    emptyBody: "ルールに一致するリポジトリはまだありません。一致したものは自動でここに表示されます。",
    notStored: "ブラウザーに変更を保存できませんでした。Asterism を閉じると失われます。",
  },
  ko: {
    title: "스마트 컬렉션",
    create: "새 스마트 컬렉션",
    edit: "규칙 편집",
    delete: "스마트 컬렉션 삭제",
    emptyBody: "아직 규칙과 일치하는 저장소가 없습니다. 일치하는 저장소는 자동으로 여기에 표시됩니다.",
    notStored: "브라우저에 변경 사항을 저장하지 못했습니다. Asterism을 닫으면 사라집니다.",
  },
};

/** The matching entries per collection id. */
export type SmartCollectionMatches = ReadonlyMap<string, ReadonlySet<LibraryEntry>>;

export function matchSmartCollections(
  collections: readonly SmartCollection[],
  entries: readonly LibraryEntry[],
  now: Date = new Date(),
): SmartCollectionMatches {
  return new Map(
    collections.map(({ id, rules }) => [
      id,
      new Set(evaluateSmartCollection(rules, entries, { now, previewSize: 0 }).matched),
    ]),
  );
}

/** What the list panel needs. Without the actions, the collections can only be opened. */
export interface SmartCollectionPanel {
  collections: readonly SmartCollection[];
  matches: SmartCollectionMatches;
  onCreate?: () => void;
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
}
