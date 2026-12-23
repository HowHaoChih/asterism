/**
 * Starred-library health report engine.
 *
 * A reader with hundreds or thousands of stars owns a messy pile of links. This
 * module turns that pile into a measurable, maintainable knowledge asset: it
 * scores the library on three dimensions, grades it, proposes the five most
 * valuable clean-up actions and renders a de-identified Markdown report in
 * five locales.
 *
 * Rules that shape every decision here:
 *
 * - Pure and deterministic. The only clock read is the optional reference
 *   date; the same input always produces the same bytes.
 * - Local only. No network, no storage, no telemetry.
 * - Private by default. Only aggregate numbers ever leave the machine; a
 *   personal note is a boolean flag here, so its content cannot leak.
 * - Bounded. The report never contains more than five actions and five
 *   languages, no matter how large the library is.
 */

export type LibraryHealthGrade = "A+" | "A" | "B" | "C" | "D";

export type HealthActionPriority = "high" | "medium" | "low";

/** One starred repository, reduced to what the health report needs. */
export interface LibraryHealthRepoInput {
  /** "owner/repo"; used as the identity of the entry. */
  fullName: string;
  /** Primary language, when known. */
  language?: string | null;
  /** The owner archived the repository. */
  archived?: boolean;
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  /** Star count; sanitized, never NaN and never negative. */
  stars?: number;
  /** True when the reader wrote a private note. The note itself is never read. */
  hasPersonalNote?: boolean;
  /** Number of user tags. */
  tagsCount?: number;
  /** True when the repository belongs to at least one user collection. */
  inCollection?: boolean;
  /** SPDX license id, when known. */
  license?: string | null;
}

/** One concrete clean-up action the reader can take. */
export interface LibraryHealthActionItem {
  /** Stable, machine-readable action id. */
  id: string;
  /** How urgent the action is. */
  priority: HealthActionPriority;
  /** Number of repositories the action touches. */
  affectedCount: number;
  /** Short localized headline. */
  title: string;
  /** One localized sentence explaining the action. */
  detail: string;
}

/** The health report of a whole starred library. */
export interface LibraryHealthReport {
  /** Number of unique repositories in the audited library. */
  totalRepos: number;
  /** Overall health score, an integer between 0 and 100. */
  score: number;
  /** Letter grade derived from the score. */
  grade: LibraryHealthGrade;
  /** The three dimensions the score is built from. */
  subscores: {
    /** Maintenance activity: how much of the library is still alive. */
    freshness: number;
    /** Organization: how much of the library is tagged, noted and filed. */
    organization: number;
    /** Diversity: how widely the library spreads over languages. */
    diversity: number;
  };
  /** Raw counters behind the subscores. */
  counts: {
    /** Pushed within 180 days and not archived. */
    active: number;
    /** 181 to 365 days since the last push, or the push date is unknown. */
    aging: number;
    /** More than 365 days since the last push and not archived. */
    stale: number;
    /** Archived by the owner. */
    archived: number;
    /** At least one user tag. */
    tagged: number;
    /** Has a personal note. */
    annotated: number;
    /** Filed in at least one user collection. */
    collected: number;
    /** No detectable license. */
    missingLicense: number;
  };
  /** The most common languages, most frequent first. */
  topLanguages: Array<{ name: string; count: number; percentage: number }>;
  /** At most five actions, most urgent first. */
  actions: LibraryHealthActionItem[];
}

/** Options of the report computation. */
export interface LibraryHealthOptions {
  /** The moment the report is computed against; defaults to the current time. */
  referenceDate?: Date | string;
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

/** A repository pushed within this many days counts as active. */
export const LIBRARY_HEALTH_ACTIVE_DAYS = 180;

/** A repository pushed within this many days counts as aging, not stale. */
export const LIBRARY_HEALTH_AGING_DAYS = 365;

/** Maximum number of actions in a report. */
export const LIBRARY_HEALTH_MAX_ACTIONS = 5;

/** Maximum number of languages listed in a report. */
export const LIBRARY_HEALTH_MAX_LANGUAGES = 5;

/** Identifiers of the actionable findings the engine can report. */
export type LibraryHealthActionId =
  | "review-archived"
  | "review-stale"
  | "review-aging"
  | "add-tags"
  | "add-notes"
  | "assign-collections"
  | "check-licenses"
  | "diversify-languages";

const MS_PER_DAY = 86_400_000;

/** Weight of the freshness subscore in the overall score. */
const WEIGHT_FRESHNESS = 0.4;
/** Weight of the organization subscore in the overall score. */
const WEIGHT_ORGANIZATION = 0.35;
/** Weight of the diversity subscore in the overall score. */
const WEIGHT_DIVERSITY = 0.25;

/** Share of the library that may be stale before freshness loses 45 points. */
const PENALTY_STALE = 45;
/** Share of the library that may be aging before freshness loses 20 points. */
const PENALTY_AGING = 20;
/** Share of the library that may be archived before freshness loses 35 points. */
const PENALTY_ARCHIVED = 35;

/** Share of the library that may be untagged before organization loses 40 points. */
const PENALTY_UNTAGGED = 40;
/** Share of the library that may be unannotated before organization loses 25 points. */
const PENALTY_UNANNOTATED = 25;
/** Share of the library that may be uncollected before organization loses 20 points. */
const PENALTY_UNCOLLECTED = 20;
/** Share of the library that may miss a license before organization loses 15 points. */
const PENALTY_NO_LICENSE = 15;

/** Share of the entropy term inside the diversity subscore. */
const WEIGHT_ENTROPY = 0.6;
/** Share of the concentration term inside the diversity subscore. */
const WEIGHT_CONCENTRATION = 0.4;

/** Concentration above which the library is worth a diversity action. */
const DOMINANCE_ACTION_THRESHOLD = 0.6;

/** The locales the engine can render. */
export type LibraryHealthLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/* -------------------------------------------------------------------------- */
/* Locale resolution                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Maps a BCP 47 tag onto a supported locale. Unknown tags fall back to
 * English, because an English document is still correct.
 */
export function resolveLibraryHealthLocale(locale?: string | null): LibraryHealthLocale {
  const raw = typeof locale === "string" ? locale.trim().toLowerCase().replace(/_/g, "-") : "";
  if (!raw) return "en";
  if (raw === "zh-tw" || raw.startsWith("zh-hant")) return "zh-TW";
  if (raw === "zh-cn" || raw.startsWith("zh-hans") || raw === "zh-sg" || raw === "zh-my") {
    return "zh-CN";
  }
  if (raw === "zh") return "zh-TW";
  if (raw === "en" || raw.startsWith("en-")) return "en";
  if (raw === "ja" || raw.startsWith("ja-")) return "ja";
  if (raw === "ko" || raw.startsWith("ko-")) return "ko";
  return "en";
}

/* -------------------------------------------------------------------------- */
/* Labels                                                                      */
/* -------------------------------------------------------------------------- */

interface ActionTemplate {
  title: string;
  /** Uses the {count}, {percent} and {language} placeholders. */
  detail: string;
}

interface LibraryHealthLabels {
  title: string;
  totalRepos: string;
  score: string;
  grade: string;
  subscores: string;
  overview: string;
  languages: string;
  actions: string;
  dimension: string;
  metric: string;
  count: string;
  percentage: string;
  language: string;
  empty: string;
  privacy: string;
  freshness: string;
  organization: string;
  diversity: string;
  active: string;
  aging: string;
  stale: string;
  archived: string;
  tagged: string;
  annotated: string;
  collected: string;
  missingLicense: string;
  priorityHigh: string;
  priorityMedium: string;
  priorityLow: string;
  actionTemplates: Record<LibraryHealthActionId, ActionTemplate>;
}

const EN_LABELS: LibraryHealthLabels = {
  title: "Starred Library Health Report",
  totalRepos: "Repositories",
  score: "Health score",
  grade: "Health grade",
  subscores: "Subscores",
  overview: "Library overview",
  languages: "Top languages",
  actions: "Priority actions",
  dimension: "Dimension",
  metric: "Metric",
  count: "Count",
  percentage: "Share",
  language: "Language",
  empty: "The library is empty, so there is nothing to maintain yet.",
  privacy: "This report contains aggregate statistics only; no personal note is included.",
  freshness: "Maintenance activity",
  organization: "Organization",
  diversity: "Language diversity",
  active: "Active (pushed within 180 days)",
  aging: "Aging or unknown (181-365 days, or no push date)",
  stale: "Stale (no push for over 365 days)",
  archived: "Archived",
  tagged: "Tagged",
  annotated: "With a personal note",
  collected: "Filed in a collection",
  missingLicense: "Missing license",
  priorityHigh: "high",
  priorityMedium: "medium",
  priorityLow: "low",
  actionTemplates: {
    "review-archived": {
      title: "Review archived repositories",
      detail:
        "{count} repositories ({percent}%) are archived. Decide whether to unstar them or to look for a maintained successor.",
    },
    "review-stale": {
      title: "Re-check stale repositories",
      detail:
        "{count} repositories ({percent}%) have not been pushed to for over a year. Confirm whether they still deserve a star.",
    },
    "review-aging": {
      title: "Refresh the activity status",
      detail:
        "{count} repositories ({percent}%) have no update for 181-365 days, or their last push date is unknown. Verify their maintenance status.",
    },
    "add-tags": {
      title: "Add the missing tags",
      detail:
        "{count} repositories ({percent}%) carry no tag. Tagging them is what makes later search and grouping possible.",
    },
    "add-notes": {
      title: "Write the missing notes",
      detail:
        "{count} repositories ({percent}%) have no personal note. One line of reasoning keeps the library meaningful later.",
    },
    "assign-collections": {
      title: "File repositories into collections",
      detail:
        "{count} repositories ({percent}%) are not part of any collection. Grouping them keeps the library navigable.",
    },
    "check-licenses": {
      title: "Check the missing licenses",
      detail:
        "{count} repositories ({percent}%) have no detectable license. Record one so that reuse stays safe.",
    },
    "diversify-languages": {
      title: "Broaden the language coverage",
      detail:
        "{count} repositories ({percent}%) share the language {language}. A wider spread makes the library a better signal of your taste.",
    },
  },
};

const ZH_TW_LABELS: LibraryHealthLabels = {
  title: "星標館藏健康度體檢報告",
  totalRepos: "館藏專案數",
  score: "健康總分",
  grade: "健康等第",
  subscores: "三維子分數",
  overview: "館藏概況",
  languages: "主要語言",
  actions: "優先行動建議",
  dimension: "維度",
  metric: "指標",
  count: "數量",
  percentage: "占比",
  language: "語言",
  empty: "館藏目前是空的，還沒有需要維護的項目。",
  privacy: "本報告僅包含彙總統計，不包含任何個人筆記內容。",
  freshness: "維護活躍度",
  organization: "整理完整度",
  diversity: "語言多樣性",
  active: "活躍（180 天內更新）",
  aging: "待確認（181-365 天未更新，或更新日期未知）",
  stale: "停更（超過 365 天未更新）",
  archived: "已封存",
  tagged: "已加標籤",
  annotated: "有個人筆記",
  collected: "已歸入收藏",
  missingLicense: "缺少授權",
  priorityHigh: "高",
  priorityMedium: "中",
  priorityLow: "低",
  actionTemplates: {
    "review-archived": {
      title: "檢視已封存專案",
      detail:
        "有 {count} 個專案（{percent}%）已封存，請確認是否仍值得保留，或改找維護中的替代專案。",
    },
    "review-stale": {
      title: "重新檢視停更專案",
      detail: "有 {count} 個專案（{percent}%）超過一年沒有更新，請確認是否仍需要保留星標。",
    },
    "review-aging": {
      title: "更新活躍度狀態",
      detail:
        "有 {count} 個專案（{percent}%）超過 180 天未更新或缺少更新日期，請確認其維護狀態。",
    },
    "add-tags": {
      title: "補上缺少的標籤",
      detail: "有 {count} 個專案（{percent}%）尚未加上標籤，補上標籤才能被搜尋與分組。",
    },
    "add-notes": {
      title: "補寫缺少的筆記",
      detail: "有 {count} 個專案（{percent}%）還沒有私人筆記，寫下一句理由可以讓館藏日後仍然好讀。",
    },
    "assign-collections": {
      title: "把專案歸入收藏",
      detail: "有 {count} 個專案（{percent}%）尚未歸入任何收藏，分組能讓館藏保持好瀏覽。",
    },
    "check-licenses": {
      title: "檢查缺少的授權",
      detail: "有 {count} 個專案（{percent}%）偵測不到授權條款，補上授權才能安心重用。",
    },
    "diversify-languages": {
      title: "擴大語言覆蓋",
      detail:
        "有 {count} 個專案（{percent}%）使用同一種語言 {language}，分布越廣越能反映你的品味廣度。",
    },
  },
};

const ZH_CN_LABELS: LibraryHealthLabels = {
  title: "星标馆藏健康度体检报告",
  totalRepos: "馆藏项目数",
  score: "健康总分",
  grade: "健康等第",
  subscores: "三维子分数",
  overview: "馆藏概况",
  languages: "主要语言",
  actions: "优先行动建议",
  dimension: "维度",
  metric: "指标",
  count: "数量",
  percentage: "占比",
  language: "语言",
  empty: "馆藏目前是空的，还没有需要维护的项目。",
  privacy: "本报告仅包含汇总统计，不包含任何个人笔记内容。",
  freshness: "维护活跃度",
  organization: "整理完整度",
  diversity: "语言多样性",
  active: "活跃（180 天内更新）",
  aging: "待确认（181-365 天未更新，或更新日期未知）",
  stale: "停更（超过 365 天未更新）",
  archived: "已归档",
  tagged: "已加标签",
  annotated: "有个人笔记",
  collected: "已归入收藏",
  missingLicense: "缺少许可证",
  priorityHigh: "高",
  priorityMedium: "中",
  priorityLow: "低",
  actionTemplates: {
    "review-archived": {
      title: "检查已归档项目",
      detail:
        "有 {count} 个项目（{percent}%）已归档，请确认是否仍值得保留，或改找维护中的替代项目。",
    },
    "review-stale": {
      title: "重新检查停更项目",
      detail: "有 {count} 个项目（{percent}%）超过一年没有更新，请确认是否仍需要保留星标。",
    },
    "review-aging": {
      title: "更新活跃度状态",
      detail: "有 {count} 个项目（{percent}%）超过 180 天未更新或缺少更新日期，请确认其维护状态。",
    },
    "add-tags": {
      title: "补上缺少的标签",
      detail: "有 {count} 个项目（{percent}%）尚未加上标签，补上标签才能被搜索与分组。",
    },
    "add-notes": {
      title: "补写缺少的笔记",
      detail: "有 {count} 个项目（{percent}%）还没有私人笔记，写下一句理由可以让馆藏日后仍然好读。",
    },
    "assign-collections": {
      title: "把项目归入收藏",
      detail: "有 {count} 个项目（{percent}%）尚未归入任何收藏，分组能让馆藏保持好浏览。",
    },
    "check-licenses": {
      title: "检查缺少的许可证",
      detail: "有 {count} 个项目（{percent}%）检测不到许可证条款，补上许可证才能安心重用。",
    },
    "diversify-languages": {
      title: "扩大语言覆盖",
      detail: "有 {count} 个项目（{percent}%）使用同一种语言 {language}，分布越广越能反映你的品味广度。",
    },
  },
};

const JA_LABELS: LibraryHealthLabels = {
  title: "スター募集のヘルスレポート",
  totalRepos: "リポジトリ数",
  score: "ヘルススコア",
  grade: "ヘルスグレード",
  subscores: "サブスコア",
  overview: "ライブラリの概要",
  languages: "主な言語",
  actions: "優先アクション",
  dimension: "観点",
  metric: "指標",
  count: "件数",
  percentage: "割合",
  language: "言語",
  empty: "ライブラリは空です。いま保守すべき項目はありません。",
  privacy: "本レポートは集計値のみを含み、個人メモは含まれません。",
  freshness: "メンテナンス活性",
  organization: "整理の完了度",
  diversity: "言語の多様性",
  active: "アクティブ（180 日以内に更新）",
  aging: "要確認（181-365 日未更新、または更新日不明）",
  stale: "停止（365 日超の未更新）",
  archived: "アーカイブ済み",
  tagged: "タグ済み",
  annotated: "個人メモあり",
  collected: "コレクション收录済み",
  missingLicense: "ライセンスなし",
  priorityHigh: "高",
  priorityMedium: "中",
  priorityLow: "低",
  actionTemplates: {
    "review-archived": {
      title: "アーカイブ済みリポジトリを見直す",
      detail:
        "{count} 件のリポジトリ（{percent}%）がアーカイブ済みです。スターを外すか、代替候補を探すかを決めましょう。",
    },
    "review-stale": {
      title: "停止したリポジトリを再確認する",
      detail:
        "{count} 件のリポジトリ（{percent}%）が 1 年以上更新されていません。スターを残す理由を確認しましょう。",
    },
    "review-aging": {
      title: "活動状況を更新する",
      detail:
        "{count} 件のリポジトリ（{percent}%）が 181-365 日更新されていないか、更新日が不明です。メンテナンス状況を確認しましょう。",
    },
    "add-tags": {
      title: "不足しているタグを付ける",
      detail:
        "{count} 件のリポジトリ（{percent}%）にタグがありません。タグ付けが後の検索と整理を可能にします。",
    },
    "add-notes": {
      title: "不足しているメモを書く",
      detail:
        "{count} 件のリポジトリ（{percent}%）に個人メモがありません。理由を一言残すと、後の閲覧が方便になります。",
    },
    "assign-collections": {
      title: "リポジトリをコレクションに収める",
      detail:
        "{count} 件のリポジトリ（{percent}%）がどのコレクションにも属していません。グループ化でライブラリが歩きやすくなります。",
    },
    "check-licenses": {
      title: "不足しているライセンスを確認する",
      detail:
        "{count} 件のリポジトリ（{percent}%）でライセンスを検出できません。再利用が安全 있도록記録しましょう。",
    },
    "diversify-languages": {
      title: "言語の分布を広げる",
      detail:
        "{count} 件のリポジトリ（{percent}%）が言語 {language} に集中しています。分布が広いほど趣味のシグナルとして強くなります。",
    },
  },
};

const KO_LABELS: LibraryHealthLabels = {
  title: "저장한 라이브러리 헬스 리포트",
  totalRepos: "저장소 수",
  score: "헬스 점수",
  grade: "헬스 등급",
  subscores: "하위 점수",
  overview: "라이브러리 개요",
  languages: "주요 언어",
  actions: "우선 조치",
  dimension: "기준",
  metric: "지표",
  count: "개수",
  percentage: "비중",
  language: "언어",
  empty: "라이브러리가 비어 있어 유지 관리할 항목이 아직 없습니다.",
  privacy: "이 보고서는 집계 통계만 포함하며 개인 메모는 포함하지 않습니다.",
  freshness: "유지 관리 활성도",
  organization: "정리 완성도",
  diversity: "언어 다양성",
  active: "활성 (180일 이내 갱신)",
  aging: "확인 필요 (181-365일 미갱신 또는 갱신일 불명)",
  stale: "휴지 (365일 초과 미갱신)",
  archived: "보관됨",
  tagged: "태그 있음",
  annotated: "개인 메모 있음",
  collected: "컬렉션 포함",
  missingLicense: "라이선스 없음",
  priorityHigh: "높음",
  priorityMedium: "보통",
  priorityLow: "낮음",
  actionTemplates: {
    "review-archived": {
      title: "보관된 저장소 검토하기",
      detail:
        "{count}개의 저장소({percent}%)가 보관 상태입니다. 스타를 해제할지, 유지되는 대안을 찾을지 결정하세요.",
    },
    "review-stale": {
      title: "휴지 저장소 다시 확인하기",
      detail:
        "{count}개의 저장소({percent}%)가 1년 이상 갱신되지 않았습니다. 여전히 스타를 남길 이유가 있는지 확인하세요.",
    },
    "review-aging": {
      title: "활동 상태 갱신하기",
      detail:
        "{count}개의 저장소({percent}%)가 181-365일 갱신되지 않았거나 마지막 갱신일을 알 수 없습니다. 유지 관리 상태를 확인하세요.",
    },
    "add-tags": {
      title: "누락된 태그 추가하기",
      detail:
        "{count}개의 저장소({percent}%)에 태그가 없습니다. 태그가 있어야 나중에 검색과 분류가 가능합니다.",
    },
    "add-notes": {
      title: "누락된 메모 작성하기",
      detail:
        "{count}개의 저장소({percent}%)에 개인 메모가 없습니다. 이유 한 줄이 라이브러리를 오래 유용하게 만듭니다.",
    },
    "assign-collections": {
      title: "저장소를 컬렉션에 배치하기",
      detail:
        "{count}개의 저장소({percent}%)가 어떤 컬렉션에도 속하지 않습니다. 묶어 두면 라이브러리를 찾기 쉬워집니다.",
    },
    "check-licenses": {
      title: "누락된 라이선스 확인하기",
      detail:
        "{count}개의 저장소({percent}%)에서 라이선스를 확인할 수 없습니다. 재사용이 안전하도록 기록하세요.",
    },
    "diversify-languages": {
      title: "언어 분포 넓히기",
      detail:
        "{count}개의 저장소({percent}%)가 {language} 언어에 집중되어 있습니다. 분포가 넓을수록 취향 신호가 강해집니다.",
    },
  },
};

const LABELS_BY_LOCALE: Readonly<Record<LibraryHealthLocale, LibraryHealthLabels>> = {
  "zh-TW": ZH_TW_LABELS,
  "zh-CN": ZH_CN_LABELS,
  en: EN_LABELS,
  ja: JA_LABELS,
  ko: KO_LABELS,
};

/* -------------------------------------------------------------------------- */
/* Normalization                                                               */
/* -------------------------------------------------------------------------- */

interface NormalizedRepo {
  fullName: string;
  /** Display name of the language, or null when it is unknown. */
  language: string | null;
  archived: boolean;
  /** Days since the last push, or null when the push date is unknown. */
  daysSincePush: number | null;
  stars: number;
  hasNote: boolean;
  tags: number;
  collected: boolean;
  hasLicense: boolean;
}

/** A count is never NaN, never infinite and never negative. */
function safeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  return Math.floor(Math.min(value, Number.MAX_SAFE_INTEGER));
}

/** A language name is trimmed and never empty; "unknown" counts as unknown. */
function safeLanguage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (text.toLowerCase() === "unknown") return null;
  return text;
}

/** A license id counts as missing when it is blank or "noassertion". */
function hasLicense(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (!text) return false;
  return text.toLowerCase() !== "noassertion";
}

/** The reference moment of the report; invalid input falls back to the clock. */
function resolveReferenceMs(value: Date | string | undefined): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value.trim());
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

/**
 * Days since the last push.
 *
 * An unparseable or missing date yields null instead of NaN, so an invalid
 * timestamp can never poison the arithmetic. A push dated in the future
 * yields a negative age and therefore counts as active.
 */
function daysSincePush(pushedAt: unknown, referenceMs: number): number | null {
  if (typeof pushedAt !== "string") return null;
  const text = pushedAt.trim();
  if (!text) return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return null;
  return Math.floor((referenceMs - ms) / MS_PER_DAY);
}

/**
 * Turns the raw input into a clean, de-duplicated list.
 *
 * The same repository must not be counted twice, whatever its casing, and an
 * entry without a usable name is dropped.
 */
function normalizeRepos(
  repos: readonly LibraryHealthRepoInput[],
  referenceMs: number,
): NormalizedRepo[] {
  const out: NormalizedRepo[] = [];
  if (!Array.isArray(repos)) return out;
  const seen = new Set<string>();
  for (const repo of repos) {
    if (!repo || typeof repo !== "object") continue;
    const fullName = typeof repo.fullName === "string" ? repo.fullName.trim() : "";
    if (!fullName) continue;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      fullName,
      language: safeLanguage(repo.language),
      archived: repo.archived === true,
      daysSincePush: daysSincePush(repo.pushedAt, referenceMs),
      stars: safeCount(repo.stars),
      hasNote: repo.hasPersonalNote === true,
      tags: safeCount(repo.tagsCount),
      collected: repo.inCollection === true,
      hasLicense: hasLicense(repo.license),
    });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Scoring                                                                     */
/* -------------------------------------------------------------------------- */

/** Clamps a score into the 0..100 range and rounds it to an integer. */
function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return Math.round(value);
}

/** Maps a score onto its letter grade. */
export function gradeForLibraryHealthScore(score: number): LibraryHealthGrade {
  if (score >= 95) return "A+";
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 55) return "C";
  return "D";
}

interface BucketCounts {
  active: number;
  aging: number;
  stale: number;
  archived: number;
}

/**
 * Splits the library into the four activity buckets.
 *
 * An archived repository is counted as archived whatever its push date is. A
 * repository without a usable push date cannot be proven active and cannot be
 * proven stale, so it lands in the aging bucket together with the 181-365 day
 * window. The four buckets therefore always add up to the library size.
 */
function bucketByActivity(repos: readonly NormalizedRepo[]): BucketCounts {
  const buckets: BucketCounts = { active: 0, aging: 0, stale: 0, archived: 0 };
  for (const repo of repos) {
    if (repo.archived) {
      buckets.archived += 1;
      continue;
    }
    const days = repo.daysSincePush;
    if (days === null || days > LIBRARY_HEALTH_AGING_DAYS) {
      if (days === null) buckets.aging += 1;
      else buckets.stale += 1;
      continue;
    }
    if (days <= LIBRARY_HEALTH_ACTIVE_DAYS) {
      buckets.active += 1;
      continue;
    }
    buckets.aging += 1;
  }
  return buckets;
}

/** The maintenance activity subscore. */
function freshnessScore(buckets: BucketCounts, total: number): number {
  if (total <= 0) return 100;
  const stale = buckets.stale / total;
  const aging = buckets.aging / total;
  const archived = buckets.archived / total;
  return clampScore(100 - PENALTY_STALE * stale - PENALTY_AGING * aging - PENALTY_ARCHIVED * archived);
}

interface OrganizationCounts {
  tagged: number;
  annotated: number;
  collected: number;
  missingLicense: number;
}

/** The organization subscore: how much of the library is tagged, noted and filed. */
function organizationScore(counts: OrganizationCounts, total: number): number {
  if (total <= 0) return 100;
  const untagged = (total - counts.tagged) / total;
  const unannotated = (total - counts.annotated) / total;
  const uncollected = (total - counts.collected) / total;
  const noLicense = counts.missingLicense / total;
  return clampScore(
    100 -
      PENALTY_UNTAGGED * untagged -
      PENALTY_UNANNOTATED * unannotated -
      PENALTY_UNCOLLECTED * uncollected -
      PENALTY_NO_LICENSE * noLicense,
  );
}

interface LanguageStats {
  /** Lower-cased language key to repository count. */
  counts: Map<string, number>;
  /** Lower-cased language key to the display name used in the report. */
  display: Map<string, string>;
  /** Number of repositories whose language is known. */
  known: number;
  /** Number of distinct known languages. */
  distinct: number;
  /** Share of the largest known language. */
  maxShare: number;
}

/**
 * Counts the languages of the library; unknown languages are left out.
 *
 * The count is case-insensitive, so "TypeScript" and "typescript" belong to
 * the same language. The display name keeps the spelling of the first
 * occurrence, so the report reads naturally.
 */
function languageStats(repos: readonly NormalizedRepo[]): LanguageStats {
  const counts = new Map<string, number>();
  const display = new Map<string, string>();
  let known = 0;
  for (const repo of repos) {
    if (!repo.language) continue;
    known += 1;
    const key = repo.language.toLowerCase();
    const current = counts.get(key);
    if (current === undefined) {
      counts.set(key, 1);
      display.set(key, repo.language);
    } else {
      counts.set(key, current + 1);
    }
  }
  let max = 0;
  for (const count of counts.values()) if (count > max) max = count;
  return {
    counts,
    display,
    known,
    distinct: counts.size,
    maxShare: known > 0 ? max / known : 0,
  };
}

/**
 * The diversity subscore.
 *
 * The normalized entropy measures how evenly the library spreads over the
 * languages it actually declares; the concentration term measures how much a
 * single language dominates. Repositories without a language are left out,
 * because the technology of an unlabeled repository cannot be inferred.
 */
function diversityScore(stats: LanguageStats): number {
  if (stats.known <= 0 || stats.distinct <= 1) return 0;
  let entropy = 0;
  for (const count of stats.counts.values()) {
    const p = count / stats.known;
    if (p <= 0) continue;
    entropy -= p * Math.log(p);
  }
  const normalized = entropy / Math.log(stats.distinct);
  const safeEntropy = Number.isFinite(normalized) ? Math.min(1, Math.max(0, normalized)) : 0;
  const concentration = Math.min(1, Math.max(0, stats.maxShare));
  return clampScore(100 * (WEIGHT_ENTROPY * safeEntropy + WEIGHT_CONCENTRATION * (1 - concentration)));
}

/* -------------------------------------------------------------------------- */
/* Actions                                                                     */
/* -------------------------------------------------------------------------- */

/** The base urgency of each action before it is scaled by the library size. */
const BASE_PRIORITY: Record<LibraryHealthActionId, HealthActionPriority> = {
  "review-archived": "high",
  "review-stale": "medium",
  "review-aging": "low",
  "add-tags": "medium",
  "add-notes": "low",
  "assign-collections": "low",
  "check-licenses": "low",
  "diversify-languages": "low",
};

/**
 * Raises the urgency of an action when it touches a large share of the
 * library. The thresholds are fixed, so the same library always produces the
 * same priorities.
 */
function escalatePriority(
  base: HealthActionPriority,
  ratio: number,
): HealthActionPriority {
  if (base === "high") return "high";
  if (base === "medium") return ratio >= 0.5 ? "high" : "medium";
  if (ratio >= 0.6) return "high";
  if (ratio >= 0.3) return "medium";
  return "low";
}

/** Fills the {count}, {percent} and {language} placeholders of a template. */
function fillTemplate(template: string, count: number, percent: string, language: string): string {
  return template
    .split("{count}")
    .join(String(count))
    .split("{percent}")
    .join(percent)
    .split("{language}")
    .join(language);
}

/** The rank used when sorting the actions. */
const PRIORITY_RANK: Record<HealthActionPriority, number> = { high: 0, medium: 1, low: 2 };

interface ActionDraft {
  id: LibraryHealthActionId;
  affectedCount: number;
}

/**
 * Builds the actionable findings of the library.
 *
 * Only findings that touch at least one repository are kept, and the result
 * is sorted by urgency first and by the number of affected repositories
 * second, so the most valuable action always comes first.
 */
function buildActionDrafts(
  repos: readonly NormalizedRepo[],
  buckets: BucketCounts,
  organization: OrganizationCounts,
  stats: LanguageStats,
): ActionDraft[] {
  const total = repos.length;
  if (total <= 0) return [];
  const drafts: ActionDraft[] = [];
  const push = (id: LibraryHealthActionId, affectedCount: number): void => {
    if (affectedCount > 0) drafts.push({ id, affectedCount });
  };

  push("review-archived", buckets.archived);
  push("review-stale", buckets.stale);
  push("review-aging", buckets.aging);
  push("add-tags", total - organization.tagged);
  push("add-notes", total - organization.annotated);
  push("assign-collections", total - organization.collected);
  push("check-licenses", organization.missingLicense);

  if (stats.distinct >= 1 && stats.maxShare >= DOMINANCE_ACTION_THRESHOLD) {
    let dominant = 0;
    for (const count of stats.counts.values()) if (count > dominant) dominant = count;
    push("diversify-languages", dominant);
  }

  drafts.sort((a, b) => {
    const rankA = PRIORITY_RANK[escalatePriority(BASE_PRIORITY[a.id], a.affectedCount / total)];
    const rankB = PRIORITY_RANK[escalatePriority(BASE_PRIORITY[b.id], b.affectedCount / total)];
    if (rankA !== rankB) return rankA - rankB;
    if (a.affectedCount !== b.affectedCount) return b.affectedCount - a.affectedCount;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return drafts.slice(0, LIBRARY_HEALTH_MAX_ACTIONS);
}

/** Builds the localized action list of a report. */
function buildActions(
  drafts: readonly ActionDraft[],
  total: number,
  labels: LibraryHealthLabels,
  language: string,
): LibraryHealthActionItem[] {
  return drafts.map((draft) => {
    const ratio = total > 0 ? draft.affectedCount / total : 0;
    const priority = escalatePriority(BASE_PRIORITY[draft.id], ratio);
    const percent = (ratio * 100).toFixed(1);
    const template = labels.actionTemplates[draft.id];
    return {
      id: draft.id,
      priority,
      affectedCount: draft.affectedCount,
      title: template.title,
      detail: fillTemplate(template.detail, draft.affectedCount, percent, language),
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Entry points                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Computes the health report of a starred library.
 *
 * The computation is pure and local: the only clock read is the optional
 * reference date, and every counter is derived from the given repositories.
 *
 * @param repos the starred repositories of the library.
 * @param options the reference moment and the locale of the action texts.
 */
export function computeLibraryHealthReport(
  repos: readonly LibraryHealthRepoInput[],
  options?: { referenceDate?: Date | string; locale?: string },
): LibraryHealthReport {
  const opts = options ?? {};
  const locale = resolveLibraryHealthLocale(opts.locale);
  const labels = LABELS_BY_LOCALE[locale];
  const referenceMs = resolveReferenceMs(opts.referenceDate);
  const normalized = normalizeRepos(repos, referenceMs);
  const total = normalized.length;

  if (total === 0) {
    return {
      totalRepos: 0,
      score: 100,
      grade: "A+",
      subscores: { freshness: 100, organization: 100, diversity: 100 },
      counts: {
        active: 0,
        aging: 0,
        stale: 0,
        archived: 0,
        tagged: 0,
        annotated: 0,
        collected: 0,
        missingLicense: 0,
      },
      topLanguages: [],
      actions: [],
    };
  }

  const buckets = bucketByActivity(normalized);
  const organization: OrganizationCounts = {
    tagged: 0,
    annotated: 0,
    collected: 0,
    missingLicense: 0,
  };
  for (const repo of normalized) {
    if (repo.tags > 0) organization.tagged += 1;
    if (repo.hasNote) organization.annotated += 1;
    if (repo.collected) organization.collected += 1;
    if (!repo.hasLicense) organization.missingLicense += 1;
  }

  const stats = languageStats(normalized);
  const freshness = freshnessScore(buckets, total);
  const organizationScoreValue = organizationScore(organization, total);
  const diversity = diversityScore(stats);

  const score = clampScore(
    WEIGHT_FRESHNESS * freshness +
      WEIGHT_ORGANIZATION * organizationScoreValue +
      WEIGHT_DIVERSITY * diversity,
  );

  const topLanguages = Array.from(stats.counts.entries())
    .map(([key, count]) => ({
      name: stats.display.get(key) ?? key,
      count,
      percentage: Math.round((count / total) * 1000) / 10,
    }))
    .sort((a, b) => {
      if (a.count !== b.count) return b.count - a.count;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    })
    .slice(0, LIBRARY_HEALTH_MAX_LANGUAGES);

  const drafts = buildActionDrafts(normalized, buckets, organization, stats);
  const dominantLanguage = topLanguages[0]?.name ?? "";
  const actions = buildActions(drafts, total, labels, dominantLanguage);

  return {
    totalRepos: total,
    score,
    grade: gradeForLibraryHealthScore(score),
    subscores: {
      freshness,
      organization: organizationScoreValue,
      diversity,
    },
    counts: {
      active: buckets.active,
      aging: buckets.aging,
      stale: buckets.stale,
      archived: buckets.archived,
      tagged: organization.tagged,
      annotated: organization.annotated,
      collected: organization.collected,
      missingLicense: organization.missingLicense,
    },
    topLanguages,
    actions,
  };
}

/* -------------------------------------------------------------------------- */
/* Markdown                                                                    */
/* -------------------------------------------------------------------------- */

/** Control characters that no renderer understands, plus zero-width marks. */
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const HIDDEN_CHARS_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** Makes a value safe inside a Markdown document or table cell. */
function escapeMarkdown(value: string): string {
  if (typeof value !== "string") return "";
  let text = value.replace(CONTROL_CHARS_RE, "").replace(HIDDEN_CHARS_RE, "");
  text = text.replace(/\r\n|\r|\n/g, " ");
  text = text.replace(/<\s*\/?\s*script\b[^>]*>/gi, "");
  text = text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  text = text.replace(/\\/g, "\\\\");
  text = text.replace(/\|/g, "\\|");
  return text.trim();
}

/** The localized headline of a priority. */
function priorityLabel(labels: LibraryHealthLabels, priority: HealthActionPriority): string {
  if (priority === "high") return labels.priorityHigh;
  if (priority === "medium") return labels.priorityMedium;
  return labels.priorityLow;
}

/**
 * Renders the health report as a Markdown document.
 *
 * The document contains aggregate numbers only: no repository name, no star
 * count and no personal note ever reaches it. The same report and locale
 * always produce the same bytes.
 *
 * @param report the report to render.
 * @param locale the locale of the document; falls back to English.
 */
export function formatLibraryHealthMarkdown(
  report: LibraryHealthReport,
  locale?: string,
): string {
  const labels = LABELS_BY_LOCALE[resolveLibraryHealthLocale(locale)];
  const safeReport = report ?? ({} as LibraryHealthReport);
  const total = Number.isFinite(safeReport.totalRepos) ? Math.max(0, Math.floor(safeReport.totalRepos)) : 0;
  const score = Number.isFinite(safeReport.score) ? Math.max(0, Math.min(100, Math.floor(safeReport.score))) : 0;
  const grade = safeReport.grade ?? "D";
  const subscores = safeReport.subscores ?? { freshness: 0, organization: 0, diversity: 0 };
  const counts = safeReport.counts ?? {
    active: 0,
    aging: 0,
    stale: 0,
    archived: 0,
    tagged: 0,
    annotated: 0,
    collected: 0,
    missingLicense: 0,
  };
  const languages = Array.isArray(safeReport.topLanguages) ? safeReport.topLanguages : [];
  const actions = Array.isArray(safeReport.actions) ? safeReport.actions : [];
  const dominantLanguage = languages[0]?.name ?? "";

  const lines: string[] = [];
  lines.push("# " + escapeMarkdown(labels.title));
  lines.push("");
  lines.push("- **" + escapeMarkdown(labels.totalRepos) + "**: " + String(total));
  lines.push("- **" + escapeMarkdown(labels.score) + "**: " + String(score) + " / 100");
  lines.push("- **" + escapeMarkdown(labels.grade) + "**: " + escapeMarkdown(String(grade)));
  lines.push("");
  if (total === 0) {
    lines.push("_" + escapeMarkdown(labels.empty) + "_");
    lines.push("");
  }

  lines.push("## " + escapeMarkdown(labels.subscores));
  lines.push("");
  lines.push("| " + escapeMarkdown(labels.dimension) + " | " + escapeMarkdown(labels.score) + " |");
  lines.push("| --- | --- |");
  lines.push("| " + escapeMarkdown(labels.freshness) + " | " + String(subscores.freshness ?? 0) + " |");
  lines.push(
    "| " + escapeMarkdown(labels.organization) + " | " + String(subscores.organization ?? 0) + " |",
  );
  lines.push("| " + escapeMarkdown(labels.diversity) + " | " + String(subscores.diversity ?? 0) + " |");
  lines.push("");

  lines.push("## " + escapeMarkdown(labels.overview));
  lines.push("");
  lines.push("| " + escapeMarkdown(labels.metric) + " | " + escapeMarkdown(labels.count) + " |");
  lines.push("| --- | --- |");
  const overviewRows: Array<[string, number]> = [
    [labels.active, counts.active],
    [labels.aging, counts.aging],
    [labels.stale, counts.stale],
    [labels.archived, counts.archived],
    [labels.tagged, counts.tagged],
    [labels.annotated, counts.annotated],
    [labels.collected, counts.collected],
    [labels.missingLicense, counts.missingLicense],
  ];
  for (const [label, value] of overviewRows) {
    const count = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    lines.push("| " + escapeMarkdown(label) + " | " + String(count) + " |");
  }
  lines.push("");

  if (languages.length > 0) {
    lines.push("## " + escapeMarkdown(labels.languages));
    lines.push("");
    lines.push(
      "| " +
        escapeMarkdown(labels.language) +
        " | " +
        escapeMarkdown(labels.count) +
        " | " +
        escapeMarkdown(labels.percentage) +
        " |",
    );
    lines.push("| --- | --- | --- |");
    for (const language of languages) {
      const percentage = Number.isFinite(language.percentage) ? language.percentage : 0;
      lines.push(
        "| " +
          escapeMarkdown(language.name) +
          " | " +
          String(Math.max(0, Math.floor(language.count))) +
          " | " +
          percentage.toFixed(1) +
          "% |",
      );
    }
    lines.push("");
  }

  if (actions.length > 0) {
    lines.push("## " + escapeMarkdown(labels.actions));
    lines.push("");
    let index = 1;
    for (const action of actions) {
      const template = labels.actionTemplates[action.id as LibraryHealthActionId];
      const count = Number.isFinite(action.affectedCount)
        ? Math.max(0, Math.floor(action.affectedCount))
        : 0;
      const percent = total > 0 ? ((count / total) * 100).toFixed(1) : "0.0";
      const title = template ? template.title : action.title;
      const detail = template
        ? fillTemplate(template.detail, count, percent, dominantLanguage)
        : action.detail;
      lines.push(
        String(index) +
          ". **[" +
          escapeMarkdown(priorityLabel(labels, action.priority)) +
          "]** " +
          escapeMarkdown(title) +
          " — " +
          escapeMarkdown(detail),
      );
      index += 1;
    }
    lines.push("");
  }

  lines.push("> " + escapeMarkdown(labels.privacy));
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}
