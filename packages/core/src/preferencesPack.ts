/**
 * Preferences Pack (`asterism.preferences.v1`): the interface preferences of one device as a small
 * JSON file that another device can read.
 *
 * `PREFERENCE_SPECS` is the whole vocabulary, in both directions. A value leaves or enters only
 * under one of its keys and only when it is one of the listed choices, a whole number in range or a
 * boolean. No free text exists in the format, so a token, a note, a star or a collection has no
 * place to hide in, not even under an allowed key.
 *
 * Left out on purpose: progress and dates (they belong to one device), saved filters (they can name
 * people), and the sync switches (a file must not turn on writes to GitHub).
 *
 * Pure and total: nothing here throws, and nothing from a file is echoed back in a message.
 */
import { MAX_CURATION_HABIT_TARGET, MIN_CURATION_HABIT_TARGET } from "./curationHabitGoals.ts";
import { LOCALE_OPTIONS, normalizeLocale, SUPPORTED_LOCALES, type SupportedLocale } from "./i18n.ts";

export const PREFERENCES_PACK_SCHEMA = "asterism.preferences.v1";

/** A full pack is below 1 KB. The room is for other formatting and for keys of later versions. */
export const MAX_PREFERENCES_PACK_BYTES = 32 * 1024;

/* ------------------------------------------------------------------ *
 * Vocabulary
 * ------------------------------------------------------------------ */

export interface PreferenceValues {
  "general.language": SupportedLocale;
  "appearance.theme": "system" | "dark" | "light";
  "appearance.accent": "ink" | "amber" | "cobalt" | "emerald" | "rose";
  "appearance.readingSize": "compact" | "default" | "comfortable" | "large";
  "appearance.motion": "system" | "reduce";
  "lists.density": "comfortable" | "compact";
  "goals.newStars": number;
  "goals.notesWritten": number;
  "goals.queueReviews": number;
  "checklist.collapsed": boolean;
  "checklist.dismissed": boolean;
}

export type PreferenceKey = keyof PreferenceValues;
export type PreferenceValue = PreferenceValues[PreferenceKey];
/** What a device has set. A key that is missing was never set there. */
export type PreferenceSnapshot = Partial<PreferenceValues>;

/** The tuples keep a union of choices in one piece. */
type PreferenceSpec<V> = [V] extends [string]
  ? { kind: "choice"; options: readonly V[] }
  : [V] extends [number]
    ? { kind: "count"; min: number; max: number }
    : { kind: "flag" };

const GOAL = {
  kind: "count",
  min: MIN_CURATION_HABIT_TARGET,
  max: MAX_CURATION_HABIT_TARGET,
} as const;

/** Every preference a pack can hold, in the order of the file and of the preview. */
export const PREFERENCE_SPECS: {
  readonly [K in PreferenceKey]: PreferenceSpec<PreferenceValues[K]>;
} = {
  "general.language": { kind: "choice", options: SUPPORTED_LOCALES },
  "appearance.theme": { kind: "choice", options: ["system", "dark", "light"] },
  "appearance.accent": { kind: "choice", options: ["ink", "amber", "cobalt", "emerald", "rose"] },
  "appearance.readingSize": {
    kind: "choice",
    options: ["compact", "default", "comfortable", "large"],
  },
  "appearance.motion": { kind: "choice", options: ["system", "reduce"] },
  "lists.density": { kind: "choice", options: ["comfortable", "compact"] },
  "goals.newStars": GOAL,
  "goals.notesWritten": GOAL,
  "goals.queueReviews": GOAL,
  "checklist.collapsed": { kind: "flag" },
  "checklist.dismissed": { kind: "flag" },
};

export const PREFERENCE_KEYS = Object.keys(PREFERENCE_SPECS) as PreferenceKey[];

/** True only for a value the app itself could have stored under this key. Nothing is coerced. */
export function isPreferenceValue<K extends PreferenceKey>(
  key: K,
  value: unknown,
): value is PreferenceValues[K] {
  if (!Object.hasOwn(PREFERENCE_SPECS, key)) return false;
  const spec = PREFERENCE_SPECS[key] as
    | { kind: "choice"; options: readonly unknown[] }
    | { kind: "count"; min: number; max: number }
    | { kind: "flag" };
  if (spec.kind === "choice") return spec.options.includes(value);
  if (spec.kind === "flag") return typeof value === "boolean";
  return Number.isInteger(value) && (value as number) >= spec.min && (value as number) <= spec.max;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Own data properties only: nothing arrives through a prototype and no getter runs. */
const ownValue = (source: object, key: string): unknown =>
  Object.getOwnPropertyDescriptor(source, key)?.value;

/** The usable preferences of `source` in the fixed order. Everything else is left behind. */
export function normalizePreferenceSnapshot(source: unknown): PreferenceSnapshot {
  if (!isRecord(source)) return {};
  return Object.fromEntries(
    PREFERENCE_KEYS.map((key) => [key, ownValue(source, key)] as const).filter(([key, value]) =>
      isPreferenceValue(key, value),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Export
 * ------------------------------------------------------------------ */

export interface PreferencesPackV1 {
  schema: typeof PREFERENCES_PACK_SCHEMA;
  /** The day of the export as `YYYY-MM-DD`; left out when it is not a real day. */
  exportedOn?: string;
  preferences: PreferenceSnapshot;
}

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value);
}

/** The same preferences and day always give the same pack, whatever the order of `source`. */
export function buildPreferencesPack(source: unknown, day?: string): PreferencesPackV1 {
  return {
    schema: PREFERENCES_PACK_SCHEMA,
    ...(isDay(day) && { exportedOn: day }),
    preferences: normalizePreferenceSnapshot(source),
  };
}

export function formatPreferencesPack(pack: PreferencesPackV1): string {
  return `${JSON.stringify(buildPreferencesPack(pack.preferences, pack.exportedOn), null, 2)}\n`;
}

/** Digits of a real day are all that can vary, so the name is safe on every file system. */
export function preferencesPackFilename(day?: string): string {
  return isDay(day) ? `asterism-preferences-${day}.json` : "asterism-preferences.json";
}

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

export type PreferencesPackError =
  | "empty"
  | "too_large"
  | "not_json"
  /** Valid JSON, but another kind of file, such as a full backup. */
  | "not_a_pack"
  /** Written by a later version of the app. */
  | "newer_version"
  | "no_preferences";

export type PreferencesPackReading =
  | {
      ok: true;
      pack: PreferencesPackV1;
      /** Known preferences whose value this version does not accept. */
      invalid: PreferenceKey[];
      /** How many entries are not preferences this version knows. Never named: they can be anything. */
      ignored: number;
    }
  | { ok: false; error: PreferencesPackError };

/** For a check before a file or a pasted text is read. */
export function isPreferencesPackTooLarge(text: string): boolean {
  // A UTF-16 unit takes at least one byte, so a long text is refused without encoding it.
  return (
    text.length > MAX_PREFERENCES_PACK_BYTES ||
    new TextEncoder().encode(text).length > MAX_PREFERENCES_PACK_BYTES
  );
}

export function readPreferencesPack(text: string): PreferencesPackReading {
  const refuse = (error: PreferencesPackError) => ({ ok: false, error }) as const;
  if (typeof text !== "string") return refuse("empty");
  if (isPreferencesPackTooLarge(text)) return refuse("too_large");
  // `trim` also takes the byte order mark some editors put in front.
  const clean = text.trim();
  if (!clean) return refuse("empty");

  let data: unknown;
  try {
    data = JSON.parse(clean);
  } catch {
    return refuse("not_json");
  }
  if (!isRecord(data)) return refuse("not_a_pack");
  const schema = ownValue(data, "schema");
  if (schema !== PREFERENCES_PACK_SCHEMA) {
    const version = typeof schema === "string" && /^asterism\.preferences\.v([1-9]\d{0,8})$/.exec(schema);
    return refuse(version ? "newer_version" : "not_a_pack");
  }
  const source = ownValue(data, "preferences");
  if (!isRecord(source)) return refuse("no_preferences");

  const day = ownValue(data, "exportedOn");
  const pack = buildPreferencesPack(source, isDay(day) ? day : undefined);
  const names = Object.keys(source);
  const known = PREFERENCE_KEYS.filter((key) => names.includes(key));
  if (known.length === 0) return refuse("no_preferences");
  return {
    ok: true,
    pack,
    invalid: known.filter((key) => !Object.hasOwn(pack.preferences, key)),
    ignored: names.length - known.length,
  };
}

/* ------------------------------------------------------------------ *
 * Preview and plan
 * ------------------------------------------------------------------ */

export type PreferenceDiffStatus = "changed" | "unchanged" | "invalid";

export interface PreferenceDiffRow {
  key: PreferenceKey;
  status: PreferenceDiffStatus;
  /** What this device has; undefined when it was never set. */
  current?: PreferenceValue;
  /** What the pack has; undefined for an invalid row. */
  next?: PreferenceValue;
}

export interface PreferencesPackDiff {
  /** One row for each known preference in the pack, in the fixed order. */
  rows: PreferenceDiffRow[];
  counts: Record<PreferenceDiffStatus, number>;
  ignored: number;
}

export function diffPreferencesPack(
  reading: Extract<PreferencesPackReading, { ok: true }>,
  current: unknown,
): PreferencesPackDiff {
  const here = normalizePreferenceSnapshot(current);
  const there = normalizePreferenceSnapshot(reading.pack.preferences);
  const counts = { changed: 0, unchanged: 0, invalid: 0 };
  const rows: PreferenceDiffRow[] = [];
  for (const key of PREFERENCE_KEYS) {
    const next = there[key];
    if (next === undefined && !reading.invalid.includes(key)) continue;
    const status = next === undefined ? "invalid" : next === here[key] ? "unchanged" : "changed";
    counts[status] += 1;
    rows.push({ key, status, current: here[key], next });
  }
  return { rows, counts, ignored: reading.ignored };
}

/** What applying writes: the changed rows and nothing else, checked once more. */
export function planPreferencesPack(diff: PreferencesPackDiff): PreferenceSnapshot {
  return normalizePreferenceSnapshot(
    Object.fromEntries(
      diff.rows.filter(({ status }) => status === "changed").map(({ key, next }) => [key, next]),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Copy
 * ------------------------------------------------------------------ */

interface PreferencesPackCopy {
  labels: Record<PreferenceKey, string>;
  options: {
    "appearance.theme": Record<PreferenceValues["appearance.theme"], string>;
    "appearance.accent": Record<PreferenceValues["appearance.accent"], string>;
    "appearance.readingSize": Record<PreferenceValues["appearance.readingSize"], string>;
    "appearance.motion": Record<PreferenceValues["appearance.motion"], string>;
    "lists.density": Record<PreferenceValues["lists.density"], string>;
  };
  perWeek: (count: number) => string;
  yes: string;
  no: string;
  unset: string;
  errors: Record<PreferencesPackError, string>;
  summary: Record<PreferenceDiffStatus | "ignored", (count: number) => string>;
  join: string;
  end: string;
}

const COPY: Record<SupportedLocale, PreferencesPackCopy> = {
  "zh-TW": {
    labels: {
      "general.language": "介面與 AI 語言",
      "appearance.theme": "主題",
      "appearance.accent": "強調色",
      "appearance.readingSize": "字體大小",
      "appearance.motion": "動態效果",
      "lists.density": "列表閱讀密度",
      "goals.newStars": "每週目標：新增星標",
      "goals.notesWritten": "每週目標：撰寫筆記",
      "goals.queueReviews": "每週目標：完成研讀",
      "checklist.collapsed": "收合「五步上手」",
      "checklist.dismissed": "隱藏「五步上手」",
    },
    options: {
      "appearance.theme": { system: "跟隨系統", dark: "深色", light: "淺色" },
      "appearance.accent": {
        ink: "靜謐墨色",
        amber: "琥珀天文台",
        cobalt: "深空鈷藍",
        emerald: "森系翠綠",
        rose: "編輯部玫瑰",
      },
      "appearance.readingSize": { compact: "緊湊", default: "標準", comfortable: "舒適", large: "大字" },
      "appearance.motion": { system: "跟隨系統", reduce: "降低動態" },
      "lists.density": { comfortable: "舒適閱讀", compact: "高密度掃描" },
    },
    perWeek: (count) => `每週 ${count} 個`,
    yes: "是",
    no: "否",
    unset: "未設定",
    errors: {
      empty: "沒有內容。請貼上偏好設定包，或選擇它的 JSON 檔案。",
      too_large: `內容超過 ${MAX_PREFERENCES_PACK_BYTES / 1024} KB，不會是偏好設定包。請確認選到的檔案。`,
      not_json: "這不是完整的 JSON。請重新複製整份內容，或改用下載的檔案。",
      not_a_pack: "這個 JSON 不是偏好設定包。完整備份請改用「資料與本機」的匯入。",
      newer_version: "這份偏好設定包來自較新的 Asterism。請先更新這台裝置再匯入。",
      no_preferences: "這份偏好設定包裡沒有這個版本認得的偏好設定。",
    },
    summary: {
      changed: (n) => `${n} 項會變更`,
      unchanged: (n) => `${n} 項相同`,
      invalid: (n) => `${n} 項的值無效`,
      ignored: (n) => `略過 ${n} 個不認得的項目`,
    },
    join: "，",
    end: "。",
  },
  "zh-CN": {
    labels: {
      "general.language": "界面与 AI 语言",
      "appearance.theme": "主题",
      "appearance.accent": "强调色",
      "appearance.readingSize": "字体大小",
      "appearance.motion": "动态效果",
      "lists.density": "列表阅读密度",
      "goals.newStars": "每周目标：新增星标",
      "goals.notesWritten": "每周目标：撰写笔记",
      "goals.queueReviews": "每周目标：完成研读",
      "checklist.collapsed": "收起“五步上手”",
      "checklist.dismissed": "隐藏“五步上手”",
    },
    options: {
      "appearance.theme": { system: "跟随系统", dark: "深色", light: "浅色" },
      "appearance.accent": {
        ink: "静谧墨色",
        amber: "琥珀天文台",
        cobalt: "深空钴蓝",
        emerald: "森系翠绿",
        rose: "编辑部玫瑰",
      },
      "appearance.readingSize": { compact: "紧凑", default: "标准", comfortable: "舒适", large: "大字" },
      "appearance.motion": { system: "跟随系统", reduce: "减少动态" },
      "lists.density": { comfortable: "舒适阅读", compact: "高密度扫描" },
    },
    perWeek: (count) => `每周 ${count} 个`,
    yes: "是",
    no: "否",
    unset: "未设置",
    errors: {
      empty: "没有内容。请粘贴偏好设置包，或选择它的 JSON 文件。",
      too_large: `内容超过 ${MAX_PREFERENCES_PACK_BYTES / 1024} KB，不会是偏好设置包。请确认选择的文件。`,
      not_json: "这不是完整的 JSON。请重新复制全部内容，或改用下载的文件。",
      not_a_pack: "这个 JSON 不是偏好设置包。完整备份请改用“数据与本地”的导入。",
      newer_version: "这份偏好设置包来自较新的 Asterism。请先更新这台设备再导入。",
      no_preferences: "这份偏好设置包里没有这个版本认得的偏好设置。",
    },
    summary: {
      changed: (n) => `${n} 项会更改`,
      unchanged: (n) => `${n} 项相同`,
      invalid: (n) => `${n} 项的值无效`,
      ignored: (n) => `略过 ${n} 个不认得的项目`,
    },
    join: "，",
    end: "。",
  },
  en: {
    labels: {
      "general.language": "Interface & AI language",
      "appearance.theme": "Theme",
      "appearance.accent": "Accent colour",
      "appearance.readingSize": "Font size",
      "appearance.motion": "Motion",
      "lists.density": "List reading density",
      "goals.newStars": "Weekly goal: new stars",
      "goals.notesWritten": "Weekly goal: notes written",
      "goals.queueReviews": "Weekly goal: queue reviews",
      "checklist.collapsed": "Fold “Start in five steps”",
      "checklist.dismissed": "Hide “Start in five steps”",
    },
    options: {
      "appearance.theme": { system: "Match system", dark: "Dark", light: "Light" },
      "appearance.accent": {
        ink: "Quiet ink",
        amber: "Observatory amber",
        cobalt: "Deep-space cobalt",
        emerald: "Forest emerald",
        rose: "Editorial rose",
      },
      "appearance.readingSize": { compact: "Compact", default: "Default", comfortable: "Comfortable", large: "Large" },
      "appearance.motion": { system: "Match system", reduce: "Reduce motion" },
      "lists.density": { comfortable: "Comfortable", compact: "Compact" },
    },
    perWeek: (count) => `${count} a week`,
    yes: "Yes",
    no: "No",
    unset: "Not set",
    errors: {
      empty: "There is nothing to read. Paste a Preferences Pack or choose its JSON file.",
      too_large: `This is over ${MAX_PREFERENCES_PACK_BYTES / 1024} KB, so it is not a Preferences Pack. Check which file you chose.`,
      not_json: "This is not complete JSON. Copy the whole pack again, or use the downloaded file.",
      not_a_pack: "This JSON is not a Preferences Pack. For a full backup, use the import under Data & local.",
      newer_version: "This pack comes from a newer version of Asterism. Update this device, then import it.",
      no_preferences: "This pack holds no preferences that this version knows.",
    },
    summary: {
      changed: (n) => `${n} to change`,
      unchanged: (n) => `${n} already the same`,
      invalid: (n) => `${n} with a value that cannot be used`,
      ignored: (n) => `${n} unknown ${n === 1 ? "entry" : "entries"} skipped`,
    },
    join: ", ",
    end: ".",
  },
  ja: {
    labels: {
      "general.language": "表示と AI の言語",
      "appearance.theme": "テーマ",
      "appearance.accent": "アクセントカラー",
      "appearance.readingSize": "文字サイズ",
      "appearance.motion": "動き",
      "lists.density": "リストの表示密度",
      "goals.newStars": "週の目標：新しいスター",
      "goals.notesWritten": "週の目標：書いたメモ",
      "goals.queueReviews": "週の目標：読書キューのレビュー",
      "checklist.collapsed": "「5ステップで開始」を折りたたむ",
      "checklist.dismissed": "「5ステップで開始」を隠す",
    },
    options: {
      "appearance.theme": { system: "システムに合わせる", dark: "ダーク", light: "ライト" },
      "appearance.accent": {
        ink: "静かなインク",
        amber: "天文台アンバー",
        cobalt: "深宇宙コバルト",
        emerald: "森のエメラルド",
        rose: "編集部ローズ",
      },
      "appearance.readingSize": { compact: "小さめ", default: "標準", comfortable: "大きめ", large: "特大" },
      "appearance.motion": { system: "システムに合わせる", reduce: "動きを減らす" },
      "lists.density": { comfortable: "ゆったり", compact: "高密度" },
    },
    perWeek: (count) => `週 ${count} 件`,
    yes: "はい",
    no: "いいえ",
    unset: "未設定",
    errors: {
      empty: "内容がありません。設定パックを貼り付けるか、JSON ファイルを選んでください。",
      too_large: `${MAX_PREFERENCES_PACK_BYTES / 1024} KB を超えているため、設定パックではありません。選んだファイルを確認してください。`,
      not_json: "JSON が途中で切れているか、形式が違います。全体をコピーし直すか、ダウンロードしたファイルを使ってください。",
      not_a_pack: "この JSON は設定パックではありません。完全なバックアップは「データとローカル」から読み込んでください。",
      newer_version: "この設定パックは新しいバージョンの Asterism で作られています。この端末を更新してから読み込んでください。",
      no_preferences: "この設定パックには、このバージョンで使える設定がありません。",
    },
    summary: {
      changed: (n) => `${n} 件を変更`,
      unchanged: (n) => `${n} 件は同じ`,
      invalid: (n) => `${n} 件は値が無効`,
      ignored: (n) => `不明な ${n} 件は無視`,
    },
    join: "、",
    end: "。",
  },
  ko: {
    labels: {
      "general.language": "인터페이스 및 AI 언어",
      "appearance.theme": "테마",
      "appearance.accent": "강조 색상",
      "appearance.readingSize": "글자 크기",
      "appearance.motion": "움직임",
      "lists.density": "리스트 읽기 밀도",
      "goals.newStars": "주간 목표: 새 스타",
      "goals.notesWritten": "주간 목표: 작성한 메모",
      "goals.queueReviews": "주간 목표: 독서 큐 리뷰",
      "checklist.collapsed": "‘5단계로 시작하기’ 접기",
      "checklist.dismissed": "‘5단계로 시작하기’ 숨기기",
    },
    options: {
      "appearance.theme": { system: "시스템 설정 따르기", dark: "다크", light: "라이트" },
      "appearance.accent": {
        ink: "차분한 잉크",
        amber: "천문대 앰버",
        cobalt: "심우주 코발트",
        emerald: "숲의 에메랄드",
        rose: "편집부 로즈",
      },
      "appearance.readingSize": { compact: "작게", default: "기본", comfortable: "크게", large: "아주 크게" },
      "appearance.motion": { system: "시스템 설정 따르기", reduce: "움직임 줄이기" },
      "lists.density": { comfortable: "넓게", compact: "조밀하게" },
    },
    perWeek: (count) => `주 ${count}개`,
    yes: "예",
    no: "아니요",
    unset: "설정 안 됨",
    errors: {
      empty: "내용이 없습니다. 환경설정 팩을 붙여넣거나 JSON 파일을 선택하세요.",
      too_large: `${MAX_PREFERENCES_PACK_BYTES / 1024}KB가 넘으므로 환경설정 팩이 아닙니다. 선택한 파일을 확인하세요.`,
      not_json: "온전한 JSON이 아닙니다. 전체 내용을 다시 복사하거나 다운로드한 파일을 사용하세요.",
      not_a_pack: "이 JSON은 환경설정 팩이 아닙니다. 전체 백업은 ‘데이터 및 로컬’에서 가져오세요.",
      newer_version: "더 새로운 버전의 Asterism에서 만든 팩입니다. 이 기기를 업데이트한 뒤 가져오세요.",
      no_preferences: "이 팩에는 이 버전에서 사용할 수 있는 환경설정이 없습니다.",
    },
    summary: {
      changed: (n) => `${n}개 변경`,
      unchanged: (n) => `${n}개 동일`,
      invalid: (n) => `${n}개는 값이 올바르지 않음`,
      ignored: (n) => `알 수 없는 항목 ${n}개 건너뜀`,
    },
    join: ", ",
    end: ".",
  },
};

/** Unknown languages fall back to English. */
const copyFor = (locale?: string | null) => COPY[normalizeLocale(locale, "en")];

export function preferenceLabel(key: PreferenceKey, locale?: string | null): string {
  return copyFor(locale).labels[key];
}

/** The value as the settings page names it. Undefined reads as "not set". */
export function formatPreferenceValue(
  key: PreferenceKey,
  value: PreferenceValue | undefined,
  locale?: string | null,
): string {
  const copy = copyFor(locale);
  if (!isPreferenceValue(key, value)) return copy.unset;
  if (typeof value === "number") return copy.perWeek(value);
  if (typeof value === "boolean") return value ? copy.yes : copy.no;
  if (key === "general.language") {
    return LOCALE_OPTIONS.find(({ code }) => code === value)?.nativeLabel ?? copy.unset;
  }
  const options: Record<string, string> = copy.options[key as keyof PreferencesPackCopy["options"]];
  return options[value];
}

export function describePreferencesPackError(
  error: PreferencesPackError,
  locale?: string | null,
): string {
  return copyFor(locale).errors[error];
}

/** One sentence with the counts of a preview; counts of zero are left out. */
export function summarizePreferencesPackDiff(
  { counts, ignored }: PreferencesPackDiff,
  locale?: string | null,
): string {
  const copy = copyFor(locale);
  const all = { ...counts, ignored };
  return `${(["changed", "unchanged", "invalid", "ignored"] as const)
    // "0 to change" is worth saying: it is why there is nothing to apply.
    .filter((part) => part === "changed" || all[part] > 0)
    .map((part) => copy.summary[part](all[part]))
    .join(copy.join)}${copy.end}`;
}
