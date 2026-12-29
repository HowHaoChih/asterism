import type { SupportedLocale } from "@asterism/core";

/** Words only the Library's phone layout needs. */
export interface LibraryMobileCopy {
  filters: string;
  filtersActive: (count: number) => string;
  select: string;
  done: string;
  show: (count: number) => string;
  health: string;
  healthy: string;
  dormant: string;
  noLicense: string;
  unorganized: string;
  addTag: string;
  removeTag: (tag: string) => string;
  tagLimit: (count: number) => string;
  /** A field of the note editor was changed elsewhere; the newer value follows. */
  noteChanged: string;
  tagsChanged: string;
  emptyValue: string;
  keepMine: string;
  useNewer: string;
}

export const LIBRARY_MOBILE_COPY: Record<SupportedLocale, LibraryMobileCopy> = {
  en: {
    filters: "Filters",
    filtersActive: (count) => `Filters, ${count} on`,
    select: "Select",
    done: "Done",
    show: (count) => `Show ${count}`,
    health: "Health",
    healthy: "Looks healthy",
    dormant: "No recent updates",
    noLicense: "No license",
    unorganized: "No list or tag",
    addTag: "Add tag",
    removeTag: (tag) => `Remove tag ${tag}`,
    tagLimit: (count) => `Up to ${count} tags`,
    noteChanged: "This note was changed elsewhere. Saved now:",
    tagsChanged: "These tags were changed elsewhere. Saved now:",
    emptyValue: "(empty)",
    keepMine: "Keep mine",
    useNewer: "Use the newer one",
  },
  "zh-TW": {
    filters: "篩選",
    filtersActive: (count) => `篩選，已套用 ${count} 項`,
    select: "選取",
    done: "完成",
    show: (count) => `顯示 ${count} 個`,
    health: "健康度",
    healthy: "狀態良好",
    dormant: "久未更新",
    noLicense: "沒有授權條款",
    unorganized: "尚未分類",
    addTag: "新增標籤",
    removeTag: (tag) => `移除標籤 ${tag}`,
    tagLimit: (count) => `最多 ${count} 個標籤`,
    noteChanged: "這則筆記已在別處修改，目前儲存的是：",
    tagsChanged: "標籤已在別處修改，目前儲存的是：",
    emptyValue: "（空白）",
    keepMine: "保留我的",
    useNewer: "改用較新的",
  },
  "zh-CN": {
    filters: "筛选",
    filtersActive: (count) => `筛选，已应用 ${count} 项`,
    select: "选择",
    done: "完成",
    show: (count) => `显示 ${count} 个`,
    health: "健康度",
    healthy: "状态良好",
    dormant: "久未更新",
    noLicense: "没有许可证",
    unorganized: "尚未分类",
    addTag: "添加标签",
    removeTag: (tag) => `移除标签 ${tag}`,
    tagLimit: (count) => `最多 ${count} 个标签`,
    noteChanged: "这则笔记已在别处修改，目前保存的是：",
    tagsChanged: "标签已在别处修改，目前保存的是：",
    emptyValue: "（空白）",
    keepMine: "保留我的",
    useNewer: "改用较新的",
  },
  ja: {
    filters: "絞り込み",
    filtersActive: (count) => `絞り込み、${count} 件適用中`,
    select: "選択",
    done: "完了",
    show: (count) => `${count} 件を表示`,
    health: "健全性",
    healthy: "良好です",
    dormant: "長く更新なし",
    noLicense: "ライセンスなし",
    unorganized: "未分類",
    addTag: "タグを追加",
    removeTag: (tag) => `タグ ${tag} を削除`,
    tagLimit: (count) => `タグは ${count} 個まで`,
    noteChanged: "このメモは別の場所で変更されました。現在の保存内容：",
    tagsChanged: "タグは別の場所で変更されました。現在の保存内容：",
    emptyValue: "（空）",
    keepMine: "自分の内容を残す",
    useNewer: "新しい内容を使う",
  },
  ko: {
    filters: "필터",
    filtersActive: (count) => `필터, ${count}개 적용`,
    select: "선택",
    done: "완료",
    show: (count) => `${count}개 보기`,
    health: "상태",
    healthy: "양호",
    dormant: "오래 업데이트 없음",
    noLicense: "라이선스 없음",
    unorganized: "미분류",
    addTag: "태그 추가",
    removeTag: (tag) => `${tag} 태그 삭제`,
    tagLimit: (count) => `태그는 ${count}개까지`,
    noteChanged: "이 메모는 다른 곳에서 변경되었습니다. 현재 저장된 내용:",
    tagsChanged: "태그가 다른 곳에서 변경되었습니다. 현재 저장된 내용:",
    emptyValue: "(비어 있음)",
    keepMine: "내 내용 유지",
    useNewer: "최신 내용 사용",
  },
};
