import type { SupportedLocale } from "@asterism/core";

export interface ConstellationCopy {
  title: string;
  subtitle: string;
  you: string;
  chartAria: string;
  /** One line of help at the foot of the chart. */
  hint: string;
  pinned: string;
  /** Repositories of one person that the user kept or starred as well. */
  overlap: string;
  kept: string;
  consensus: string;
  stars: string;
  topRepos: string;
  noRepos: string;
  closest: string;
  /** Why somebody ranks here: the overlap counts too, not only what was kept. */
  overlapAndKept: (overlap: number, kept: number) => string;
  linked: (n: number) => string;
  /** Repositories two followed people both starred. */
  sharedBetween: (n: number) => string;
  /** Repositories of one person that the user kept or starred as well. */
  sharedWithYou: (n: number) => string;
  back: string;
  focus: string;
  showAll: string;
  shown: (shown: number, total: number) => string;
  filterAria: string;
  legendDistance: string;
  legendSize: string;
  legendRing: string;
  legendConsensus: string;
  legendAffinity: string;
  emptyTitle: string;
  emptyBody: string;
  nodeAria: (login: string, overlap: number, kept: number, consensus: number, stars: number) => string;
}

export const CONSTELLATION_COPY: Record<SupportedLocale, ConstellationCopy> = {
  "zh-TW": {
    title: "你的開源星群",
    subtitle: "離你越近，代表與你的品味越接近。",
    you: "你",
    chartAria: "追蹤對象的星群關係圖",
    hint: "選取星點或星軌查看，用星點卡片的準星聚焦",
    pinned: "已固定",
    overlap: "重疊",
    kept: "收錄",
    consensus: "共識",
    stars: "星標",
    topRepos: "代表專案",
    noRepos: "尚未同步到星標",
    closest: "最近的三顆星",
    overlapAndKept: (overlap, kept) => `重疊 ${overlap} · 收錄 ${kept}`,
    linked: (n) => `與 ${n} 人有共識星軌`,
    sharedBetween: (n) => `共同按星 ${n} 個`,
    sharedWithYou: (n) => `你也收錄或按星 ${n} 個`,
    back: "返回",
    focus: "聚焦這顆星與鄰居",
    showAll: "顯示全圖",
    shown: (shown, total) => (total > shown ? `顯示 ${total} 人中的前 ${shown} 位` : `${shown} 人`),
    filterAria: "篩選星群",
    legendDistance: "距離：品味接近度",
    legendSize: "大小：星標數",
    legendRing: "高貢獻者",
    legendConsensus: "共同星標",
    legendAffinity: "你也收錄",
    emptyTitle: "星群還在成形",
    emptyBody: "追蹤至少兩位對象並完成同步後，這裡會畫出他們與你的關係。",
    nodeAria: (login, overlap, kept, consensus, stars) =>
      `@${login}，重疊 ${overlap}，收錄 ${kept}，共識 ${consensus}，星標 ${stars}`,
  },
  "zh-CN": {
    title: "你的开源星群",
    subtitle: "离你越近，代表与你的品味越接近。",
    you: "你",
    chartAria: "关注对象的星群关系图",
    hint: "选择星点或星轨查看，用星点卡片的准星聚焦",
    pinned: "已固定",
    overlap: "重叠",
    kept: "收录",
    consensus: "共识",
    stars: "星标",
    topRepos: "代表项目",
    noRepos: "尚未同步到星标",
    closest: "最近的三颗星",
    overlapAndKept: (overlap, kept) => `重叠 ${overlap} · 收录 ${kept}`,
    linked: (n) => `与 ${n} 人有共识星轨`,
    sharedBetween: (n) => `共同按星 ${n} 个`,
    sharedWithYou: (n) => `你也收录或按星 ${n} 个`,
    back: "返回",
    focus: "聚焦这颗星与邻居",
    showAll: "显示全图",
    shown: (shown, total) => (total > shown ? `显示 ${total} 人中的前 ${shown} 位` : `${shown} 人`),
    filterAria: "筛选星群",
    legendDistance: "距离：品味接近度",
    legendSize: "大小：星标数",
    legendRing: "高贡献者",
    legendConsensus: "共同星标",
    legendAffinity: "你也收录",
    emptyTitle: "星群还在成形",
    emptyBody: "关注至少两位对象并完成同步后，这里会画出他们与你的关系。",
    nodeAria: (login, overlap, kept, consensus, stars) =>
      `@${login}，重叠 ${overlap}，收录 ${kept}，共识 ${consensus}，星标 ${stars}`,
  },
  en: {
    title: "Your open-source constellation",
    subtitle: "The closer someone sits to you, the closer their taste aligns with yours.",
    you: "You",
    chartAria: "Constellation of the people you follow",
    hint: "Select a star or line; focus with the crosshair on the star’s card",
    pinned: "Pinned",
    overlap: "Overlap",
    kept: "Kept",
    consensus: "Consensus",
    stars: "Stars",
    topRepos: "Notable repos",
    noRepos: "No stars synced yet",
    closest: "Your three closest stars",
    overlapAndKept: (overlap, kept) => `${overlap} overlap · ${kept} kept`,
    linked: (n) => `Shares stars with ${n} ${n === 1 ? "person" : "people"}`,
    sharedBetween: (n) => `${n} ${n === 1 ? "repo" : "repos"} starred by both`,
    sharedWithYou: (n) => `${n} ${n === 1 ? "repo" : "repos"} you kept or starred too`,
    back: "Back",
    focus: "Focus on this star and its neighbours",
    showAll: "Show all",
    shown: (shown, total) => (total > shown ? `Top ${shown} of ${total} people` : `${shown} people`),
    filterAria: "Filter the constellation",
    legendDistance: "Distance: taste match",
    legendSize: "Size: stars",
    legendRing: "Top contributor",
    legendConsensus: "Starred by both",
    legendAffinity: "You kept it too",
    emptyTitle: "Your constellation is still forming",
    emptyBody: "Follow at least two people and sync to see how they relate to you.",
    nodeAria: (login, overlap, kept, consensus, stars) =>
      `@${login}, ${overlap} overlap, ${kept} kept, ${consensus} consensus, ${stars} stars`,
  },
  ja: {
    title: "あなたのオープンソース星図",
    subtitle: "近くにいる人ほど、あなたと好みが近いことを示します。",
    you: "あなた",
    chartAria: "フォロー中の人の星図",
    hint: "星か線を選んで表示、星のカードの照準で拡大",
    pinned: "固定中",
    overlap: "重なり",
    kept: "保存",
    consensus: "一致",
    stars: "スター",
    topRepos: "代表的なリポジトリ",
    noRepos: "同期済みのスターはありません",
    closest: "最も近い 3 つの星",
    overlapAndKept: (overlap, kept) => `重なり ${overlap} · 保存 ${kept}`,
    linked: (n) => `${n} 人と共通のスターあり`,
    sharedBetween: (n) => `共通のスター ${n} 件`,
    sharedWithYou: (n) => `あなたも保存・スター ${n} 件`,
    back: "戻る",
    focus: "この星と隣の星を拡大",
    showAll: "全体を表示",
    shown: (shown, total) => (total > shown ? `${total} 人中、上位 ${shown} 人` : `${shown} 人`),
    filterAria: "星図を絞り込む",
    legendDistance: "距離：好みの近さ",
    legendSize: "大きさ：スター数",
    legendRing: "貢献上位",
    legendConsensus: "共通のスター",
    legendAffinity: "あなたも保存",
    emptyTitle: "星図はまだ形成中です",
    emptyBody: "2 人以上をフォローして同期すると、あなたとの関係がここに描かれます。",
    nodeAria: (login, overlap, kept, consensus, stars) =>
      `@${login}、重なり ${overlap}、保存 ${kept}、一致 ${consensus}、スター ${stars}`,
  },
  ko: {
    title: "나의 오픈소스 별자리",
    subtitle: "가까이 있을수록 나와 취향이 비슷한 사람입니다.",
    you: "나",
    chartAria: "팔로우하는 사람들의 별자리 관계도",
    hint: "별이나 선을 선택해 보고, 별 카드의 조준점으로 확대",
    pinned: "고정됨",
    overlap: "겹침",
    kept: "보관",
    consensus: "공통",
    stars: "스타",
    topRepos: "대표 저장소",
    noRepos: "아직 동기화된 스타가 없습니다",
    closest: "가장 가까운 세 별",
    overlapAndKept: (overlap, kept) => `겹침 ${overlap} · 보관 ${kept}`,
    linked: (n) => `${n}명과 공통 스타 있음`,
    sharedBetween: (n) => `함께 스타한 저장소 ${n}개`,
    sharedWithYou: (n) => `나도 보관하거나 스타한 저장소 ${n}개`,
    back: "뒤로",
    focus: "이 별과 이웃 별 확대",
    showAll: "전체 보기",
    shown: (shown, total) => (total > shown ? `${total}명 중 상위 ${shown}명` : `${shown}명`),
    filterAria: "별자리 필터",
    legendDistance: "거리: 취향 유사도",
    legendSize: "크기: 스타 수",
    legendRing: "주요 기여자",
    legendConsensus: "공통 스타",
    legendAffinity: "나도 보관",
    emptyTitle: "별자리가 아직 만들어지는 중입니다",
    emptyBody: "두 명 이상 팔로우하고 동기화하면 나와의 관계가 여기에 그려집니다.",
    nodeAria: (login, overlap, kept, consensus, stars) =>
      `@${login}, 겹침 ${overlap}, 보관 ${kept}, 공통 ${consensus}, 스타 ${stars}`,
  },
};
