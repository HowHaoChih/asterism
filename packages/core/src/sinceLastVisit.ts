/**
 * Since last visit: what changed in the starred library while the reader was away.
 *
 * A visit leaves a small snapshot behind (names, archive flags, stars, licenses, push dates, the
 * last known release and a vitality score). The next visit compares it with the library of today.
 * Everything is pure and local:
 *
 * - The reference time is an input, so the same input always gives the same recap.
 * - Only facts that both snapshots know are compared. A field that was unknown at either visit
 *   raises nothing, so data that arrives late never looks like news.
 * - A visit date that is missing, broken or in the future costs the elapsed time and what depends
 *   on it (daily pace, projects that went quiet), never the comparison.
 * - Lists are capped and counted. Names are matched case-insensitively and keyed with Maps, so a
 *   repository called "__proto__/x" is a plain key.
 * - The Markdown summary holds counts and dates only. No repository name, license, release tag,
 *   note or account ever reaches it.
 */
import {
  parseCurationHabitTimestamp,
  resolveCurationHabitLocale,
  type CurationHabitLocale,
} from "./curationHabitGoals.ts";
import { isoDay, isoInstant } from "./isoTime.ts";
import { assessLicense, type LicenseTier } from "./licenseAdvisor.ts";
import { VITALITY_STALE_DAYS } from "./repoVitalityScore.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export const SINCE_LAST_VISIT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type SinceLastVisitLocale = CurationHabitLocale;

/** The sections of a recap, in reading order: what may need a decision comes first. */
export const SINCE_LAST_VISIT_SECTIONS = [
  "archived",
  "license",
  "releases",
  "stars",
  "health",
  "added",
  "removed",
] as const;
export type SinceLastVisitSectionId = (typeof SINCE_LAST_VISIT_SECTIONS)[number];

/** What exactly happened to a project. */
export const SINCE_LAST_VISIT_KINDS = [
  "archived",
  "license_tightened",
  "license_lost",
  "license_changed",
  "license_relaxed",
  "license_gained",
  "release_major",
  "release",
  "stars_up",
  "stars_down",
  "quiet",
  "vitality_down",
  "revived",
  "vitality_up",
  "added",
  "removed",
] as const;
export type SinceLastVisitKind = (typeof SINCE_LAST_VISIT_KINDS)[number];

export const SINCE_LAST_VISIT_ACTIONS = [
  "review_license",
  "replace_archived",
  "read_major_release",
  "check_quiet",
  "sort_added",
  "look_again",
] as const;
export type SinceLastVisitActionId = (typeof SINCE_LAST_VISIT_ACTIONS)[number];

export interface LastVisitRelease {
  tagName: string;
  publishedAt: string;
  /** A new major version, or one with breaking changes. */
  isMajor?: boolean;
}

/** One project of a snapshot. Every field but the name may be missing, which means unknown. */
export interface LastVisitRepo {
  /** `owner/name`; matched case-insensitively. */
  fullName: string;
  archived?: boolean | null;
  stars?: number | null;
  /** SPDX id. An empty string means that GitHub recognizes no license; null means unknown. */
  license?: string | null;
  pushedAt?: string | null;
  latestRelease?: LastVisitRelease | null;
  /** 0..100, see `scoreRepoVitality`. */
  vitality?: number | null;
  /** When the project was starred or kept. */
  savedAt?: string | null;
}

export interface LastVisitSnapshot {
  /** When the visit was marked as seen. */
  visitAt: string | null;
  repos: LastVisitRepo[];
  /** The library was larger than `LAST_VISIT_MAX_REPOS`, so an unknown name is not always new. */
  truncated: boolean;
}

/** A snapshot from anywhere; nothing about it is trusted. */
export interface LastVisitSnapshotInput {
  visitAt?: Date | string | number | null;
  repos?: readonly LastVisitRepo[] | null;
  truncated?: boolean;
}

export interface SinceLastVisitOptions {
  /** The "now" of the recap. Defaults to the current time. */
  referenceDate?: Date | string | number | null;
  /** `zh-TW`, `zh-CN`, `en`, `ja` or `ko`; anything else falls back to English. */
  locale?: string | null;
  /** Projects listed per section, `SINCE_LAST_VISIT_SECTION_LIMIT` by default. */
  sectionLimit?: number;
}

export interface SinceLastVisitItem {
  /** Stable id: the section and the lowercase name. */
  id: string;
  section: SinceLastVisitSectionId;
  kind: SinceLastVisitKind;
  fullName: string;
  /** What happened, in the recap locale. */
  label: string;
  /** Numbers and dates behind it, in the recap locale; empty when there is nothing to add. */
  detail: string;
  tone: "good" | "warn" | "neutral";
}

export interface SinceLastVisitSection {
  id: SinceLastVisitSectionId;
  title: string;
  /** The listed projects, most important first. */
  items: SinceLastVisitItem[];
  /** Every project of the section, listed or not. */
  total: number;
  leftOutCount: number;
  /** How often each kind occurs, over the whole section. */
  kindCounts: Partial<Record<SinceLastVisitKind, number>>;
}

export interface SinceLastVisitAction {
  id: SinceLastVisitActionId;
  /** What to do, in the recap locale; never contains a project name. */
  title: string;
  /** How many projects it is about. */
  count: number;
  /** The project to start with. */
  fullName: string;
}

/**
 * - `first_visit`: there is no earlier snapshot to compare with
 * - `empty`: the library holds nothing right now, so there is nothing to compare
 * - `no_changes` / `changes`: the comparison ran
 */
export type SinceLastVisitStatus = "first_visit" | "empty" | "no_changes" | "changes";

export interface SinceLastVisitRecap {
  locale: SinceLastVisitLocale;
  status: SinceLastVisitStatus;
  /** The reference time as an ISO timestamp. */
  referenceDate: string;
  /** The last visit as an ISO timestamp; null when it is missing, broken or in the future. */
  previousVisitAt: string | null;
  /** Whole days since the last visit; null when the date is unknown. */
  elapsedDays: number | null;
  previousCount: number;
  currentCount: number;
  /** Distinct projects with at least one change. */
  changedProjects: number;
  /** Projects with new commits since the last visit, notable or not. */
  pushedProjects: number;
  /** Only the sections with something in them. */
  sections: SinceLastVisitSection[];
  /** The changes to look at first; at most one per project, never the reader's own stars. */
  highlights: SinceLastVisitItem[];
  actions: SinceLastVisitAction[];
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
/** Clocks of two devices, or of GitHub, may differ a little. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** Projects one snapshot remembers. */
export const LAST_VISIT_MAX_REPOS = 6000;
export const SINCE_LAST_VISIT_SECTION_LIMIT = 50;
export const SINCE_LAST_VISIT_HIGHLIGHT_LIMIT = 5;
export const SINCE_LAST_VISIT_ACTION_LIMIT = 4;
/** Highlights one section may take while other sections still have something to offer. */
const HIGHLIGHTS_PER_SECTION = 2;

/** A star change needs this size and share of the total to be notable after up to a month. */
export const SINCE_LAST_VISIT_MIN_STAR_DELTA = 20;
export const SINCE_LAST_VISIT_MIN_STAR_PERCENT = 10;
/** Large projects grow slowly in percent, so this many stars need a smaller share. */
const LARGE_STAR_DELTA = 1000;
const LARGE_STAR_PERCENT = 2;
const STAR_WINDOW_DAYS = 30;

/** A push after this many days without one is a comeback. */
export const SINCE_LAST_VISIT_REVIVED_DAYS = 180;
/** Smaller moves of the vitality score are noise. */
export const SINCE_LAST_VISIT_MIN_VITALITY_DELTA = 15;

const MAX_NAME_LENGTH = 140;
const MAX_LICENSE_LENGTH = 40;
const MAX_TAG_LENGTH = 60;

const SECTION_OF: Record<SinceLastVisitKind, SinceLastVisitSectionId> = {
  archived: "archived",
  license_tightened: "license",
  license_lost: "license",
  license_changed: "license",
  license_relaxed: "license",
  license_gained: "license",
  release_major: "releases",
  release: "releases",
  stars_up: "stars",
  stars_down: "stars",
  quiet: "health",
  vitality_down: "health",
  revived: "health",
  vitality_up: "health",
  added: "added",
  removed: "removed",
};

const PRIORITY: Record<SinceLastVisitKind, number> = {
  license_tightened: 95,
  archived: 90,
  license_lost: 84,
  release_major: 76,
  license_changed: 66,
  stars_up: 60,
  quiet: 56,
  vitality_down: 54,
  stars_down: 52,
  revived: 50,
  license_relaxed: 48,
  release: 44,
  vitality_up: 40,
  license_gained: 36,
  added: 20,
  removed: 10,
};

const TONE: Record<SinceLastVisitKind, SinceLastVisitItem["tone"]> = {
  license_tightened: "warn",
  archived: "warn",
  license_lost: "warn",
  release_major: "warn",
  license_changed: "neutral",
  stars_up: "good",
  quiet: "warn",
  vitality_down: "warn",
  stars_down: "warn",
  revived: "good",
  license_relaxed: "good",
  release: "neutral",
  vitality_up: "good",
  license_gained: "good",
  added: "neutral",
  removed: "neutral",
};

const ACTION_KINDS: Record<SinceLastVisitActionId, readonly SinceLastVisitKind[]> = {
  review_license: ["license_tightened", "license_lost", "license_changed"],
  replace_archived: ["archived"],
  read_major_release: ["release_major"],
  check_quiet: ["quiet", "vitality_down"],
  sort_added: ["added"],
  look_again: ["stars_up", "revived"],
};

/** How much a license asks for; a tier without a rank cannot be compared. */
const LICENSE_RANK: Partial<Record<LicenseTier, number>> = {
  permissive: 0,
  weak_copyleft: 1,
  strong_copyleft: 2,
  source_available: 3,
};

/* ------------------------------------------------------------------ *
 * Locale copy
 * ------------------------------------------------------------------ */

interface SinceLastVisitCopy {
  title: string;
  sections: Record<SinceLastVisitSectionId, string>;
  kinds: Record<SinceLastVisitKind, string>;
  actions: Record<SinceLastVisitActionId, (count: number) => string>;
  noLicense: string;
  saved: (date: string) => string;
  released: (tag: string, date: string) => string;
  stars: (delta: string, percent: string | null, perDay: string | null) => string;
  noPush: (days: number) => string;
  pushedAfter: (days: number) => string;
  vitality: (before: number, after: number) => string;
  markdown: {
    lastVisit: (date: string, days: number) => string;
    lastVisitUnknown: string;
    library: (before: number, after: number) => string;
    pushed: (count: number) => string;
    changes: string;
    next: string;
    count: (label: string, count: number) => string;
    status: Record<Exclude<SinceLastVisitStatus, "changes">, string>;
    privacy: string;
  };
}

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const COPY: Record<SinceLastVisitLocale, SinceLastVisitCopy> = {
  "zh-TW": {
    title: "上次造訪後的變化",
    sections: {
      archived: "新封存的專案",
      license: "授權變更",
      releases: "新版本",
      stars: "星數變化",
      health: "活躍度與健康",
      added: "新加入的專案",
      removed: "已移除的專案",
    },
    kinds: {
      archived: "已被封存，不再接受更新",
      license_tightened: "授權條款變嚴格",
      license_lost: "不再有可辨識的授權",
      license_changed: "授權已變更",
      license_relaxed: "授權條款放寬",
      license_gained: "補上了授權",
      release_major: "重大版本更新",
      release: "發布新版本",
      stars_up: "星數快速成長",
      stars_down: "星數明顯減少",
      quiet: "超過一年沒有推送",
      vitality_down: "生命力分數下降",
      revived: "沉寂後恢復開發",
      vitality_up: "生命力分數上升",
      added: "加入收藏",
      removed: "離開收藏",
    },
    actions: {
      review_license: (n) => `確認 ${n} 個專案的新授權是否仍適合你的用途`,
      replace_archived: (n) => `為 ${n} 個已封存的專案找替代方案，或記下保留原因`,
      read_major_release: (n) => `升級前先讀 ${n} 個重大版本的發布說明`,
      check_quiet: (n) => `檢查 ${n} 個趨於停滯的專案是否還值得依賴`,
      sort_added: (n) => `替 ${n} 個新加入的專案補上筆記或標籤`,
      look_again: (n) => `回頭看看 ${n} 個正在升溫的專案`,
    },
    noLicense: "無授權",
    saved: (date) => `${date} 收藏`,
    released: (tag, date) => `${tag}，${date} 發布`,
    stars: (delta, percent, perDay) =>
      `${delta} 顆星${percent ? `（${percent}）` : ""}${perDay ? `，平均每天 ${perDay}` : ""}`,
    noPush: (days) => `已 ${days} 天沒有推送`,
    pushedAfter: (days) => `相隔 ${days} 天後再次推送`,
    vitality: (before, after) => `生命力 ${before} → ${after}`,
    markdown: {
      lastVisit: (date, days) => `上次造訪：${date}（${days === 0 ? "不到一天前" : `${days} 天前`}）`,
      lastVisitUnknown: "上次造訪：日期不明",
      library: (before, after) => `收藏規模：${before} → ${after} 個專案`,
      pushed: (n) => `有新推送的專案：${n} 個`,
      changes: "變化",
      next: "建議的下一步",
      count: (label, n) => `${label}：${n}`,
      status: {
        first_visit: "這是第一次造訪，還沒有可以比較的紀錄。",
        empty: "收藏目前是空的，沒有可以比較的內容。",
        no_changes: "上次造訪後沒有值得注意的變化。",
      },
      privacy: "僅包含數量與日期，不含專案名稱、筆記與帳號。",
    },
  },
  "zh-CN": {
    title: "上次访问后的变化",
    sections: {
      archived: "新归档的项目",
      license: "许可证变更",
      releases: "新版本",
      stars: "星标数变化",
      health: "活跃度与健康",
      added: "新加入的项目",
      removed: "已移除的项目",
    },
    kinds: {
      archived: "已被归档，不再接受更新",
      license_tightened: "许可条款变严格",
      license_lost: "不再有可识别的许可证",
      license_changed: "许可证已变更",
      license_relaxed: "许可条款放宽",
      license_gained: "补上了许可证",
      release_major: "重大版本更新",
      release: "发布新版本",
      stars_up: "星标数快速增长",
      stars_down: "星标数明显减少",
      quiet: "超过一年没有推送",
      vitality_down: "生命力分数下降",
      revived: "沉寂后恢复开发",
      vitality_up: "生命力分数上升",
      added: "加入收藏",
      removed: "离开收藏",
    },
    actions: {
      review_license: (n) => `确认 ${n} 个项目的新许可证是否仍适合你的用途`,
      replace_archived: (n) => `为 ${n} 个已归档的项目找替代方案，或记下保留原因`,
      read_major_release: (n) => `升级前先读 ${n} 个重大版本的发布说明`,
      check_quiet: (n) => `检查 ${n} 个趋于停滞的项目是否还值得依赖`,
      sort_added: (n) => `给 ${n} 个新加入的项目补上笔记或标签`,
      look_again: (n) => `回头看看 ${n} 个正在升温的项目`,
    },
    noLicense: "无许可证",
    saved: (date) => `${date} 收藏`,
    released: (tag, date) => `${tag}，${date} 发布`,
    stars: (delta, percent, perDay) =>
      `${delta} 个星标${percent ? `（${percent}）` : ""}${perDay ? `，平均每天 ${perDay}` : ""}`,
    noPush: (days) => `已 ${days} 天没有推送`,
    pushedAfter: (days) => `相隔 ${days} 天后再次推送`,
    vitality: (before, after) => `生命力 ${before} → ${after}`,
    markdown: {
      lastVisit: (date, days) => `上次访问：${date}（${days === 0 ? "不到一天前" : `${days} 天前`}）`,
      lastVisitUnknown: "上次访问：日期不明",
      library: (before, after) => `收藏规模：${before} → ${after} 个项目`,
      pushed: (n) => `有新推送的项目：${n} 个`,
      changes: "变化",
      next: "建议的下一步",
      count: (label, n) => `${label}：${n}`,
      status: {
        first_visit: "这是第一次访问，还没有可以比较的记录。",
        empty: "收藏目前是空的，没有可以比较的内容。",
        no_changes: "上次访问后没有值得注意的变化。",
      },
      privacy: "仅包含数量与日期，不含项目名称、笔记与账号。",
    },
  },
  en: {
    title: "Since your last visit",
    sections: {
      archived: "Newly archived",
      license: "License changes",
      releases: "New releases",
      stars: "Star changes",
      health: "Activity and health",
      added: "Added to your library",
      removed: "Removed from your library",
    },
    kinds: {
      archived: "Archived, no more updates",
      license_tightened: "License became stricter",
      license_lost: "No recognized license anymore",
      license_changed: "License changed",
      license_relaxed: "License became more permissive",
      license_gained: "License added",
      release_major: "Major release",
      release: "New release",
      stars_up: "Gaining stars quickly",
      stars_down: "Losing stars",
      quiet: "No push for over a year",
      vitality_down: "Vitality score fell",
      revived: "Active again after a long pause",
      vitality_up: "Vitality score rose",
      added: "Added",
      removed: "Removed",
    },
    actions: {
      review_license: (n) => `Check that the new license of ${plural(n, "project")} still suits your use`,
      replace_archived: (n) =>
        `Find an alternative to ${plural(n, "archived project")}, or note why to keep ${n === 1 ? "it" : "them"}`,
      read_major_release: (n) => `Read the notes of ${plural(n, "major release")} before you upgrade`,
      check_quiet: (n) => `Check whether ${plural(n, "slowing project")} can still be relied on`,
      sort_added: (n) => `Add a note or a tag to ${plural(n, "new project")}`,
      look_again: (n) => `Take another look at ${plural(n, "project")} on the rise`,
    },
    noLicense: "no license",
    saved: (date) => `Saved ${date}`,
    released: (tag, date) => `${tag}, released ${date}`,
    stars: (delta, percent, perDay) =>
      `${delta} stars${percent ? ` (${percent})` : ""}${perDay ? `, about ${perDay} a day` : ""}`,
    noPush: (days) => `Last push ${days} days ago`,
    pushedAfter: (days) => `Pushed again after ${days} days`,
    vitality: (before, after) => `Vitality ${before} → ${after}`,
    markdown: {
      lastVisit: (date, days) =>
        `Last visit: ${date} (${days === 0 ? "less than a day ago" : `${plural(days, "day")} ago`})`,
      lastVisitUnknown: "Last visit: date unknown",
      library: (before, after) => `Library: ${before} → ${plural(after, "project")}`,
      pushed: (n) => `Projects with new commits: ${n}`,
      changes: "Changes",
      next: "Suggested next steps",
      count: (label, n) => `${label}: ${n}`,
      status: {
        first_visit: "This is the first visit, so there is nothing to compare with yet.",
        empty: "The library is empty right now, so there is nothing to compare.",
        no_changes: "Nothing notable changed since the last visit.",
      },
      privacy: "Counts and dates only. No project names, notes or account names.",
    },
  },
  ja: {
    title: "前回の訪問からの変化",
    sections: {
      archived: "新たにアーカイブ",
      license: "ライセンスの変更",
      releases: "新しいリリース",
      stars: "スター数の変化",
      health: "活動状況と健全性",
      added: "ライブラリに追加",
      removed: "ライブラリから削除",
    },
    kinds: {
      archived: "アーカイブされ、更新は終了",
      license_tightened: "ライセンス条件が厳しくなった",
      license_lost: "認識できるライセンスがなくなった",
      license_changed: "ライセンスが変わった",
      license_relaxed: "ライセンス条件が緩くなった",
      license_gained: "ライセンスが追加された",
      release_major: "メジャーリリース",
      release: "新しいリリース",
      stars_up: "スターが急増中",
      stars_down: "スターが減少",
      quiet: "1 年以上プッシュなし",
      vitality_down: "バイタリティが低下",
      revived: "長い休止のあと活動再開",
      vitality_up: "バイタリティが上昇",
      added: "追加",
      removed: "削除",
    },
    actions: {
      review_license: (n) => `${n} 件の新しいライセンスが用途に合うか確認する`,
      replace_archived: (n) => `アーカイブされた ${n} 件の代替を探すか、残す理由を書く`,
      read_major_release: (n) => `アップグレード前に ${n} 件のメジャーリリースの説明を読む`,
      check_quiet: (n) => `停滞ぎみの ${n} 件を今後も頼れるか確認する`,
      sort_added: (n) => `新しく追加した ${n} 件にノートかタグを付ける`,
      look_again: (n) => `勢いのある ${n} 件をもう一度見てみる`,
    },
    noLicense: "ライセンスなし",
    saved: (date) => `${date} に保存`,
    released: (tag, date) => `${tag}（${date} 公開）`,
    stars: (delta, percent, perDay) =>
      `スター ${delta}${percent ? `（${percent}）` : ""}${perDay ? `、1 日あたり約 ${perDay}` : ""}`,
    noPush: (days) => `最後のプッシュは ${days} 日前`,
    pushedAfter: (days) => `${days} 日ぶりにプッシュ`,
    vitality: (before, after) => `バイタリティ ${before} → ${after}`,
    markdown: {
      lastVisit: (date, days) => `前回の訪問：${date}（${days === 0 ? "1 日以内" : `${days} 日前`}）`,
      lastVisitUnknown: "前回の訪問：日付不明",
      library: (before, after) => `ライブラリ：${before} → ${after} 件`,
      pushed: (n) => `新しいプッシュがあったプロジェクト：${n} 件`,
      changes: "変化",
      next: "次のおすすめ",
      count: (label, n) => `${label}：${n}`,
      status: {
        first_visit: "初めての訪問のため、比べられる記録がまだありません。",
        empty: "ライブラリは今は空なので、比べるものがありません。",
        no_changes: "前回の訪問から目立った変化はありません。",
      },
      privacy: "件数と日付だけを含みます。プロジェクト名、ノート、アカウント名は含みません。",
    },
  },
  ko: {
    title: "지난 방문 이후 변화",
    sections: {
      archived: "새로 보관 처리됨",
      license: "라이선스 변경",
      releases: "새 릴리스",
      stars: "스타 수 변화",
      health: "활동과 건강도",
      added: "라이브러리에 추가됨",
      removed: "라이브러리에서 제거됨",
    },
    kinds: {
      archived: "보관 처리되어 업데이트 종료",
      license_tightened: "라이선스 조건이 엄격해짐",
      license_lost: "식별 가능한 라이선스가 없어짐",
      license_changed: "라이선스가 바뀜",
      license_relaxed: "라이선스 조건이 완화됨",
      license_gained: "라이선스가 추가됨",
      release_major: "메이저 릴리스",
      release: "새 릴리스",
      stars_up: "스타가 빠르게 증가",
      stars_down: "스타가 눈에 띄게 감소",
      quiet: "1년 넘게 푸시 없음",
      vitality_down: "활력 점수 하락",
      revived: "긴 휴식 후 개발 재개",
      vitality_up: "활력 점수 상승",
      added: "추가됨",
      removed: "제거됨",
    },
    actions: {
      review_license: (n) => `프로젝트 ${n}개의 새 라이선스가 용도에 맞는지 확인하기`,
      replace_archived: (n) => `보관 처리된 프로젝트 ${n}개의 대안을 찾거나 남길 이유 적기`,
      read_major_release: (n) => `업그레이드 전에 메이저 릴리스 ${n}개의 설명 읽기`,
      check_quiet: (n) => `정체된 프로젝트 ${n}개를 계속 믿고 쓸 수 있는지 확인하기`,
      sort_added: (n) => `새로 추가한 프로젝트 ${n}개에 노트나 태그 달기`,
      look_again: (n) => `떠오르는 프로젝트 ${n}개 다시 살펴보기`,
    },
    noLicense: "라이선스 없음",
    saved: (date) => `${date} 저장`,
    released: (tag, date) => `${tag}, ${date} 출시`,
    stars: (delta, percent, perDay) =>
      `스타 ${delta}${percent ? ` (${percent})` : ""}${perDay ? `, 하루 평균 약 ${perDay}` : ""}`,
    noPush: (days) => `마지막 푸시 ${days}일 전`,
    pushedAfter: (days) => `${days}일 만에 다시 푸시`,
    vitality: (before, after) => `활력 ${before} → ${after}`,
    markdown: {
      lastVisit: (date, days) => `지난 방문: ${date} (${days === 0 ? "하루 이내" : `${days}일 전`})`,
      lastVisitUnknown: "지난 방문: 날짜 알 수 없음",
      library: (before, after) => `라이브러리: 프로젝트 ${before} → ${after}개`,
      pushed: (n) => `새 푸시가 있는 프로젝트: ${n}개`,
      changes: "변화",
      next: "추천 다음 단계",
      count: (label, n) => `${label}: ${n}`,
      status: {
        first_visit: "첫 방문이라 아직 비교할 기록이 없습니다.",
        empty: "라이브러리가 지금 비어 있어 비교할 내용이 없습니다.",
        no_changes: "지난 방문 이후 눈에 띄는 변화가 없습니다.",
      },
      privacy: "개수와 날짜만 담습니다. 프로젝트 이름, 노트, 계정 이름은 담지 않습니다.",
    },
  },
};

/** One of the five locales; anything unknown is English. */
export function resolveSinceLastVisitLocale(locale?: string | null): SinceLastVisitLocale {
  return resolveCurationHabitLocale(locale);
}

/* ------------------------------------------------------------------ *
 * Reading the input
 * ------------------------------------------------------------------ */

const FULL_NAME = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
/** Control, zero-width and direction characters, which could disguise what is shown. */
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** A checked project with its dates in milliseconds, so that each one is parsed only once. */
interface ReadRepo {
  fullName: string;
  archived: boolean | null;
  stars: number | null;
  license: string | null;
  pushedMs: number | null;
  release: { tagName: string; publishedMs: number; isMajor: boolean } | null;
  vitality: number | null;
  savedMs: number | null;
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  // Cut first: the text may be of any length.
  return value.slice(0, maxLength * 4).replace(UNSAFE_TEXT, "").trim().slice(0, maxLength);
}

/** Milliseconds of a Date, a number or an ISO timestamp; null when it is unusable. */
function momentOf(value: unknown): number | null {
  if (typeof value === "string") return parseCurationHabitTimestamp(value);
  const ms = value instanceof Date ? value.getTime() : value;
  // Beyond this a Date is invalid, and toISOString would throw.
  return typeof ms === "number" && Math.abs(ms) <= 8.64e15 ? ms : null;
}

const isoOf = (ms: number | null): string | null => (ms === null ? null : isoInstant(ms));
const dateOf = (ms: number): string => isoDay(Math.floor(Math.trunc(ms) / DAY_MS));

function readRelease(value: unknown): ReadRepo["release"] {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<LastVisitRelease>;
  const tagName = cleanText(raw.tagName, MAX_TAG_LENGTH);
  const publishedMs = momentOf(raw.publishedAt);
  return tagName && publishedMs !== null ? { tagName, publishedMs, isMajor: raw.isMajor === true } : null;
}

function readRepo(value: unknown): ReadRepo | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<LastVisitRepo>;
  if (typeof raw.fullName !== "string" || raw.fullName.length > MAX_NAME_LENGTH + 20) return null;
  const fullName = raw.fullName.trim();
  if (fullName.length > MAX_NAME_LENGTH || !FULL_NAME.test(fullName)) return null;
  const { stars, vitality } = raw;
  return {
    fullName,
    archived: typeof raw.archived === "boolean" ? raw.archived : null,
    stars: typeof stars === "number" && Number.isFinite(stars) && stars >= 0 ? Math.floor(stars) : null,
    license: typeof raw.license === "string" ? cleanText(raw.license, MAX_LICENSE_LENGTH) : null,
    pushedMs: momentOf(raw.pushedAt),
    release: readRelease(raw.latestRelease),
    vitality:
      typeof vitality === "number" && vitality >= 0 && vitality <= 100 ? Math.round(vitality) : null,
    savedMs: momentOf(raw.savedAt),
  };
}

const toSnapshotRepo = (repo: ReadRepo): LastVisitRepo => ({
  fullName: repo.fullName,
  archived: repo.archived,
  stars: repo.stars,
  license: repo.license,
  vitality: repo.vitality,
  pushedAt: isoOf(repo.pushedMs),
  latestRelease: repo.release && {
    tagName: repo.release.tagName,
    publishedAt: isoInstant(repo.release.publishedMs),
    isMajor: repo.release.isMajor,
  },
  savedAt: isoOf(repo.savedMs),
});

/** Readable projects by lowercase name; the first of two entries with the same name wins. */
function readRepos(repos: unknown, limit = Infinity): Map<string, ReadRepo> {
  const byKey = new Map<string, ReadRepo>();
  if (!Array.isArray(repos)) return byKey;
  for (const raw of repos as unknown[]) {
    const repo = readRepo(raw);
    if (!repo) continue;
    const key = repo.fullName.toLowerCase();
    if (byKey.has(key)) continue;
    if (byKey.size >= limit) break;
    byKey.set(key, repo);
  }
  return byKey;
}

/**
 * The snapshot to remember for the next visit: checked, without duplicates and bounded. Of a
 * larger library the first `LAST_VISIT_MAX_REPOS` projects are kept, so pass the newest first.
 */
export function createLastVisitSnapshot(
  repos: readonly LastVisitRepo[] | null | undefined,
  visitAt: Date | string | number | null | undefined,
): LastVisitSnapshot {
  const kept = readRepos(repos, LAST_VISIT_MAX_REPOS + 1);
  const list = [...kept.values()];
  return {
    visitAt: isoOf(momentOf(visitAt)),
    repos: list.slice(0, LAST_VISIT_MAX_REPOS).map(toSnapshotRepo),
    truncated: list.length > LAST_VISIT_MAX_REPOS,
  };
}

/* ------------------------------------------------------------------ *
 * Comparing
 * ------------------------------------------------------------------ */

interface Change {
  kind: SinceLastVisitKind;
  key: string;
  fullName: string;
  /** Written only for the few changes that are shown. */
  detail: () => string;
  /** Orders changes of the same kind; higher comes first. */
  weight: number;
}

/** What the comparison of one aspect found. */
type Finding = Pick<Change, "kind" | "detail" | "weight">;

const noDetail = (): string => "";

interface Clock {
  nowMs: number;
  /** Null when the date of the last visit is unknown. */
  visitMs: number | null;
}

/** 12345 as "12,345", the same in every runtime. */
const formatCount = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const signed = (value: number): string => `${value < 0 ? "−" : "+"}${formatCount(Math.abs(value))}`;

const daysBetween = (fromMs: number, toMs: number): number => Math.floor((toMs - fromMs) / DAY_MS);

/** A date that has already happened; one in the future says nothing. */
const pastOf = (ms: number | null, nowMs: number): number | null =>
  ms === null || ms > nowMs + CLOCK_SKEW_MS ? null : ms;

function licenseChange(before: ReadRepo, after: ReadRepo, copy: SinceLastVisitCopy): Finding | null {
  const { license: from } = before;
  const { license: to } = after;
  if (from === null || to === null || from === to || from.toLowerCase() === to.toLowerCase()) return null;
  const detail = () => `${from || copy.noLicense} → ${to || copy.noLicense}`;
  const kindOf = (): SinceLastVisitKind => {
    if (!to) return "license_lost";
    if (!from) return "license_gained";
    const rankBefore = LICENSE_RANK[assessLicense(from).tier];
    const rankAfter = LICENSE_RANK[assessLicense(to).tier];
    if (rankBefore === undefined || rankAfter === undefined || rankBefore === rankAfter) {
      return "license_changed";
    }
    return rankAfter > rankBefore ? "license_tightened" : "license_relaxed";
  };
  return { kind: kindOf(), detail, weight: after.stars ?? 0 };
}

function starChange(before: ReadRepo, after: ReadRepo, clock: Clock, copy: SinceLastVisitCopy): Finding | null {
  if (before.stars === null || after.stars === null) return null;
  const delta = after.stars - before.stars;
  const size = Math.abs(delta);
  if (size < SINCE_LAST_VISIT_MIN_STAR_DELTA) return null;
  const days = clock.visitMs === null ? null : Math.max(1, (clock.nowMs - clock.visitMs) / DAY_MS);
  // Everything grows during a long absence, so the bar rises with it.
  const scale = Math.max(1, (days ?? 0) / STAR_WINDOW_DAYS);
  const percent = before.stars > 0 ? (size / before.stars) * 100 : null;
  const notable =
    percent === null ||
    percent >= SINCE_LAST_VISIT_MIN_STAR_PERCENT * scale ||
    (size >= LARGE_STAR_DELTA * scale && percent >= LARGE_STAR_PERCENT * scale);
  if (!notable) return null;
  const perDay = days === null || delta < 0 ? 0 : Math.round(delta / days);
  return {
    kind: delta > 0 ? "stars_up" : "stars_down",
    detail: () =>
      copy.stars(
        signed(delta),
        percent === null ? null : `${signed(Math.sign(delta) * Math.round(percent))}%`,
        perDay > 0 ? formatCount(perDay) : null,
      ),
    // A small project that doubled ranks with a large one that gained a few percent.
    weight: size * Math.sqrt(percent ?? 100),
  };
}

function releaseChange(before: ReadRepo, after: ReadRepo, clock: Clock, copy: SinceLastVisitCopy): Finding | null {
  const { release } = after;
  if (!release || pastOf(release.publishedMs, clock.nowMs) === null) return null;
  const { tagName, publishedMs } = release;
  const known = before.release;
  // Without a known release only one published after the visit is certain to be news.
  const isNew = known
    ? tagName !== known.tagName && publishedMs > known.publishedMs
    : clock.visitMs !== null && publishedMs > clock.visitMs;
  if (!isNew) return null;
  return {
    kind: release.isMajor ? "release_major" : "release",
    detail: () => copy.released(tagName, dateOf(publishedMs)),
    weight: publishedMs,
  };
}

function healthChange(before: ReadRepo, after: ReadRepo, clock: Clock, copy: SinceLastVisitCopy): Finding | null {
  // Archiving explains everything that follows from it.
  if (after.archived === true) return null;
  const { nowMs, visitMs } = clock;
  const pushedBefore = pastOf(before.pushedMs, nowMs);
  const pushedAfter = pastOf(after.pushedMs, nowMs);
  if (pushedBefore !== null && pushedAfter !== null) {
    const pause = daysBetween(pushedBefore, pushedAfter);
    if (pause >= SINCE_LAST_VISIT_REVIVED_DAYS) {
      return { kind: "revived", detail: () => copy.pushedAfter(pause), weight: pause };
    }
  }
  if (pushedAfter !== null && visitMs !== null) {
    const quietDays = daysBetween(pushedAfter, nowMs);
    if (quietDays >= VITALITY_STALE_DAYS && daysBetween(pushedAfter, visitMs) < VITALITY_STALE_DAYS) {
      return { kind: "quiet", detail: () => copy.noPush(quietDays), weight: quietDays };
    }
  }
  const { vitality: from } = before;
  const { vitality: to } = after;
  if (from === null || to === null) return null;
  const delta = to - from;
  if (Math.abs(delta) < SINCE_LAST_VISIT_MIN_VITALITY_DELTA) return null;
  return {
    kind: delta > 0 ? "vitality_up" : "vitality_down",
    detail: () => copy.vitality(from, to),
    weight: Math.abs(delta),
  };
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const compareChanges = (a: Change, b: Change): number =>
  PRIORITY[b.kind] - PRIORITY[a.kind] || b.weight - a.weight || compareText(a.key, b.key);

function pickHighlights(changes: readonly Change[]): Change[] {
  // What the reader starred or removed is no news to them.
  const ranked = changes.filter(({ kind }) => kind !== "added" && kind !== "removed");
  const picked: Change[] = [];
  const names = new Set<string>();
  const perSection = new Map<SinceLastVisitSectionId, number>();
  // First a mix of sections, then whatever is left by priority.
  for (const cap of [HIGHLIGHTS_PER_SECTION, Infinity]) {
    for (const change of ranked) {
      if (picked.length >= SINCE_LAST_VISIT_HIGHLIGHT_LIMIT) break;
      const used = perSection.get(SECTION_OF[change.kind]) ?? 0;
      if (names.has(change.key) || used >= cap) continue;
      picked.push(change);
      names.add(change.key);
      perSection.set(SECTION_OF[change.kind], used + 1);
    }
  }
  return picked.sort(compareChanges);
}

function suggestActions(changes: readonly Change[], copy: SinceLastVisitCopy): SinceLastVisitAction[] {
  const actions: SinceLastVisitAction[] = [];
  for (const id of SINCE_LAST_VISIT_ACTIONS) {
    const about = changes.filter(({ kind }) => ACTION_KINDS[id].includes(kind));
    const count = new Set(about.map(({ key }) => key)).size;
    if (count > 0) actions.push({ id, title: copy.actions[id](count), count, fullName: about[0]!.fullName });
  }
  return actions.slice(0, SINCE_LAST_VISIT_ACTION_LIMIT);
}

/** Compares the snapshot of the last visit with the library of today. */
export function computeSinceLastVisit(
  previous: LastVisitSnapshotInput | null | undefined,
  current: readonly LastVisitRepo[] | null | undefined,
  options: SinceLastVisitOptions = {},
): SinceLastVisitRecap {
  const locale = resolveSinceLastVisitLocale(options.locale);
  const copy = COPY[locale];
  const nowMs = momentOf(options.referenceDate) ?? Date.now();
  const rawVisitMs = momentOf(previous?.visitAt);
  const visitMs =
    rawVisitMs === null || rawVisitMs > nowMs + CLOCK_SKEW_MS ? null : Math.min(rawVisitMs, nowMs);
  const clock: Clock = { nowMs, visitMs };

  const before = readRepos(previous?.repos);
  const after = readRepos(current);
  // A list full of unreadable entries is a broken snapshot, not a library that was empty.
  const comparable = Array.isArray(previous?.repos) && (before.size > 0 || previous.repos.length === 0);

  const changes: Change[] = [];
  let pushedProjects = 0;
  if (comparable && after.size > 0) {
    for (const [key, repo] of after) {
      const { fullName } = repo;
      const known = before.get(key);
      if (!known) {
        const savedMs = pastOf(repo.savedMs, nowMs);
        const isNew = !previous?.truncated || (savedMs !== null && visitMs !== null && savedMs > visitMs);
        if (!isNew) continue;
        const detail = savedMs === null ? noDetail : () => copy.saved(dateOf(savedMs));
        changes.push({ kind: "added", key, fullName, detail, weight: savedMs ?? 0 });
        continue;
      }
      if (known.archived === false && repo.archived === true) {
        changes.push({ kind: "archived", key, fullName, detail: noDetail, weight: repo.stars ?? 0 });
      }
      for (const change of [
        licenseChange(known, repo, copy),
        releaseChange(known, repo, clock, copy),
        starChange(known, repo, clock, copy),
        healthChange(known, repo, clock, copy),
      ]) {
        if (change) changes.push({ kind: change.kind, key, fullName, detail: change.detail, weight: change.weight });
      }
      const pushedBefore = pastOf(known.pushedMs, nowMs);
      const pushedAfter = pastOf(repo.pushedMs, nowMs);
      if (pushedBefore !== null && pushedAfter !== null && pushedAfter > pushedBefore) pushedProjects += 1;
    }
    for (const [key, { fullName, stars }] of before) {
      if (!after.has(key)) changes.push({ kind: "removed", key, fullName, detail: noDetail, weight: stars ?? 0 });
    }
  }
  changes.sort(compareChanges);

  const toItem = ({ kind, key, fullName, detail }: Change): SinceLastVisitItem => ({
    id: `${SECTION_OF[kind]}:${key}`,
    section: SECTION_OF[kind],
    kind,
    fullName,
    label: copy.kinds[kind],
    detail: detail(),
    tone: TONE[kind],
  });
  const { sectionLimit } = options;
  const limit =
    typeof sectionLimit === "number" && sectionLimit >= 0
      ? Math.floor(sectionLimit)
      : SINCE_LAST_VISIT_SECTION_LIMIT;
  const bySection = new Map<SinceLastVisitSectionId, Change[]>();
  for (const change of changes) {
    const id = SECTION_OF[change.kind];
    const known = bySection.get(id);
    if (known) known.push(change);
    else bySection.set(id, [change]);
  }
  const sections = SINCE_LAST_VISIT_SECTIONS.flatMap((id): SinceLastVisitSection[] => {
    const all = bySection.get(id);
    if (!all) return [];
    const kindCounts: SinceLastVisitSection["kindCounts"] = {};
    for (const { kind } of all) kindCounts[kind] = (kindCounts[kind] ?? 0) + 1;
    const items = all.slice(0, limit).map(toItem);
    return [
      { id, title: copy.sections[id], items, total: all.length, leftOutCount: all.length - items.length, kindCounts },
    ];
  });

  return {
    locale,
    status:
      after.size === 0
        ? "empty"
        : !comparable
          ? "first_visit"
          : changes.length === 0
            ? "no_changes"
            : "changes",
    referenceDate: new Date(nowMs).toISOString(),
    previousVisitAt: comparable ? isoOf(visitMs) : null,
    elapsedDays: comparable && visitMs !== null ? daysBetween(visitMs, nowMs) : null,
    previousCount: comparable ? before.size : 0,
    currentCount: after.size,
    changedProjects: new Set(changes.map(({ key }) => key)).size,
    pushedProjects,
    sections,
    highlights: pickHighlights(changes).map(toItem),
    actions: suggestActions(changes, copy),
  };
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

/**
 * The recap as Markdown that is safe to share: built from the engine's own wording, counts and
 * dates only, so no project name, license, tag, note or account can be in it.
 */
export function formatSinceLastVisitMarkdown(recap: SinceLastVisitRecap): string {
  const { title, sections: titles, kinds, actions, markdown: copy } = COPY[recap.locale];
  const lines = [`# ${title}`, ""];
  if (recap.status === "changes" || recap.status === "no_changes") {
    lines.push(
      `- ${
        recap.previousVisitAt !== null && recap.elapsedDays !== null
          ? copy.lastVisit(recap.previousVisitAt.slice(0, 10), recap.elapsedDays)
          : copy.lastVisitUnknown
      }`,
      `- ${copy.library(recap.previousCount, recap.currentCount)}`,
      `- ${copy.pushed(recap.pushedProjects)}`,
      "",
    );
  }
  if (recap.status === "changes") {
    lines.push(`## ${copy.changes}`, "");
    for (const { id, total, kindCounts } of recap.sections) {
      lines.push(`- ${copy.count(titles[id], total)}`);
      const present = SINCE_LAST_VISIT_KINDS.filter((kind) => kindCounts[kind]);
      // A section with one possible kind would only repeat itself.
      if (id === "archived" || id === "added" || id === "removed") continue;
      for (const kind of present) lines.push(`  - ${copy.count(kinds[kind], kindCounts[kind]!)}`);
    }
    if (recap.actions.length > 0) {
      lines.push("", `## ${copy.next}`, "");
      for (const { id, count } of recap.actions) lines.push(`- [ ] ${actions[id](count)}`);
    }
  } else {
    lines.push(copy.status[recap.status]);
  }
  lines.push("", `_${copy.privacy}_`, "");
  return lines.join("\n");
}
