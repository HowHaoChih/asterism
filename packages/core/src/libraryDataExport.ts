/**
 * Library data export: the starred library as one table, in CSV or JSON, for spreadsheets and scripts.
 *
 * Pure TypeScript: no DOM, no I/O, no clock. People open the file in other programs and pass it on,
 * which drives the rules:
 * - The same library always renders to the same bytes, in any language. Rows are sorted by name and
 *   columns have one fixed order. Column names are not translated, so that scripts can rely on them.
 * - Personal notes are only read when `includeNotes` is on. Naming the column is not enough.
 * - A value that is missing or makes no sense stays empty (`null` in JSON) and is never guessed.
 * - The only link is `https://github.com/<owner>/<repo>`, built from a validated pair. Text that looks
 *   like a credential is replaced by the rules of every other public export.
 * - No CSV cell can start a spreadsheet formula. JSON has no such problem and keeps the text as it is.
 */
import { publicLine, redactForPublic, shortenPublicLine } from "./awesomeExport.ts";
import {
  awesomeReadmeRepoUrl,
  resolveAwesomeReadmeLanguage,
  type AwesomeReadmeLanguage,
} from "./awesomeReadmeGenerator.ts";
import { mayContainSecret, SECRET_PLACEHOLDER } from "./gistSync.ts";
import { normalizeSpdxId } from "./graphql.ts";
import { parseUtcInstant } from "./isoTime.ts";
import { wellFormed } from "./textScan.ts";

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

export const LIBRARY_DATA_FORMATS = ["csv", "json"] as const;
export type LibraryDataFormat = (typeof LIBRARY_DATA_FORMATS)[number];

/** Everything but the notes, in the order of the columns. */
export const LIBRARY_DATA_FIELDS = [
  "fullName",
  "url",
  "description",
  "language",
  "topics",
  "license",
  "stars",
  "forks",
  "archived",
  "pushedAt",
  "starredAt",
  "keptAt",
] as const;
export type LibraryDataField = (typeof LIBRARY_DATA_FIELDS)[number];
/** `note` is always the last column, and only there on request. */
export type LibraryDataColumn = LibraryDataField | "note";

export const LIBRARY_DATA_PRESETS = {
  all: LIBRARY_DATA_FIELDS,
  essentials: ["fullName", "url", "description", "language", "topics"],
  metrics: ["fullName", "language", "license", "stars", "forks", "archived", "pushedAt"],
} as const satisfies Record<string, readonly LibraryDataField[]>;
export type LibraryDataPreset = keyof typeof LIBRARY_DATA_PRESETS;

/** Identify the JSON document. The version changes when an existing key changes its meaning. */
export const LIBRARY_DATA_SCHEMA = "asterism.library-export";
export const LIBRARY_DATA_SCHEMA_VERSION = 1;

/** Repositories in one file; the rest are counted, and the summary says so. */
export const LIBRARY_DATA_MAX_REPOSITORIES = 20_000;

/** Put before a CSV file, it makes Excel read the text as UTF-8. Not part of the CSV itself. */
export const LIBRARY_DATA_CSV_BOM = "\ufeff";

/** One repository of the library. Everything but the name may be missing or malformed. */
export interface LibraryDataRecord {
  /** `owner/name`. */
  fullName: string;
  description?: string | null;
  language?: string | null;
  topics?: readonly string[] | null;
  /** SPDX id. */
  license?: string | null;
  stars?: number | null;
  forks?: number | null;
  archived?: boolean | null;
  /** ISO 8601, like the two dates below. */
  pushedAt?: string | null;
  starredAt?: string | null;
  keptAt?: string | null;
  /** The reader's own note. Ignored unless `includeNotes` is on. */
  note?: string | null;
}

export interface LibraryDataOptions {
  /** Default: all. The name is always part of it, and the order does not matter. */
  fields?: readonly LibraryDataField[];
  /** Default: false. */
  includeNotes?: boolean;
  /** Default and upper limit: `LIBRARY_DATA_MAX_REPOSITORIES`. */
  maxRepositories?: number;
}

export type LibraryDataValue = string | number | boolean | readonly string[] | null;
/** Has exactly the chosen columns, in their order. */
export type LibraryDataRow = Partial<Record<LibraryDataColumn, LibraryDataValue>>;

export interface LibraryDataSummary {
  /** Rows in the file. */
  repositories: number;
  /** Rows with a personal note in the file. */
  notes: number;
  /** Left out because of the limit. */
  omitted: number;
  /** Entries without a valid `owner/name`. */
  skipped: number;
  /** Entries merged into another one of the same name. */
  duplicates: number;
  /** Numbers and dates that made no sense and were left empty. */
  invalid: number;
  /** Texts cut at their maximum length. */
  shortened: number;
  /** Credentials replaced. */
  masked: number;
}

/** Everything both formats are written from. */
export interface LibraryDataExport {
  columns: LibraryDataColumn[];
  /** By name. */
  rows: LibraryDataRow[];
  summary: LibraryDataSummary;
}

/* ------------------------------------------------------------------ *
 * Languages
 * ------------------------------------------------------------------ */

export interface LibraryDataLabels {
  title: string;
  columns: Record<LibraryDataColumn, string>;
  presets: Record<LibraryDataPreset, string>;
  /** `columns` counts the notes as well. */
  size: (repositories: number, columns: number) => string;
  notes: (count: number) => string;
  omitted: (count: number) => string;
  skipped: (count: number) => string;
  duplicates: (count: number) => string;
  invalid: (count: number) => string;
  shortened: (count: number) => string;
  masked: (count: number) => string;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const LABELS: Record<AwesomeReadmeLanguage, LibraryDataLabels> = {
  "zh-TW": {
    title: "匯出收藏資料",
    columns: {
      fullName: "專案名稱",
      url: "GitHub 連結",
      description: "說明",
      language: "程式語言",
      topics: "主題",
      license: "授權",
      stars: "星數",
      forks: "分支數",
      archived: "已封存",
      pushedAt: "最後推送",
      starredAt: "加星時間",
      keptAt: "收藏時間",
      note: "私人筆記",
    },
    presets: { all: "全部欄位", essentials: "基本資料", metrics: "數據分析" },
    size: (repositories, columns) => `${repositories} 個專案，${columns} 個欄位。`,
    notes: (count) => `檔案含有 ${count} 則私人筆記。`,
    omitted: (count) => `超過單一檔案上限，有 ${count} 個專案未列入。`,
    skipped: (count) => `略過 ${count} 筆名稱無效的資料。`,
    duplicates: (count) => `合併 ${count} 筆重複的專案。`,
    invalid: (count) => `${count} 個無效的數字或日期已留空。`,
    shortened: (count) => `${count} 段過長的文字已截短。`,
    masked: (count) => `已遮蔽 ${count} 處疑似金鑰或密碼的內容。`,
  },
  "zh-CN": {
    title: "导出收藏数据",
    columns: {
      fullName: "项目名称",
      url: "GitHub 链接",
      description: "说明",
      language: "编程语言",
      topics: "主题",
      license: "许可证",
      stars: "星标数",
      forks: "复刻数",
      archived: "已归档",
      pushedAt: "最后推送",
      starredAt: "加星时间",
      keptAt: "收藏时间",
      note: "私人笔记",
    },
    presets: { all: "全部字段", essentials: "基本资料", metrics: "数据分析" },
    size: (repositories, columns) => `${repositories} 个项目，${columns} 个字段。`,
    notes: (count) => `文件含有 ${count} 条私人笔记。`,
    omitted: (count) => `超过单个文件上限，有 ${count} 个项目未列入。`,
    skipped: (count) => `跳过 ${count} 条名称无效的数据。`,
    duplicates: (count) => `合并 ${count} 条重复的项目。`,
    invalid: (count) => `${count} 个无效的数字或日期已留空。`,
    shortened: (count) => `${count} 段过长的文字已截短。`,
    masked: (count) => `已遮盖 ${count} 处疑似密钥或密码的内容。`,
  },
  en: {
    title: "Export library data",
    columns: {
      fullName: "Name",
      url: "GitHub link",
      description: "Description",
      language: "Language",
      topics: "Topics",
      license: "License",
      stars: "Stars",
      forks: "Forks",
      archived: "Archived",
      pushedAt: "Last push",
      starredAt: "Starred on",
      keptAt: "Saved on",
      note: "Personal note",
    },
    presets: { all: "All fields", essentials: "Essentials", metrics: "Metrics" },
    size: (repositories, columns) =>
      `${plural(repositories, "repository", "repositories")}, ${plural(columns, "column", "columns")}.`,
    notes: (count) => `The file contains ${plural(count, "personal note", "personal notes")}.`,
    omitted: (count) =>
      `${plural(count, "repository is", "repositories are")} left out, because one file has a limit.`,
    skipped: (count) => `Skipped ${plural(count, "entry", "entries")} without a valid name.`,
    duplicates: (count) => `Merged ${plural(count, "duplicate", "duplicates")}.`,
    invalid: (count) => `Left ${plural(count, "invalid number or date", "invalid numbers or dates")} empty.`,
    shortened: (count) => `Shortened ${plural(count, "very long text", "very long texts")}.`,
    masked: (count) => `Masked ${plural(count, "possible credential", "possible credentials")}.`,
  },
  ja: {
    title: "ライブラリのデータを書き出す",
    columns: {
      fullName: "リポジトリ名",
      url: "GitHub リンク",
      description: "説明",
      language: "言語",
      topics: "トピック",
      license: "ライセンス",
      stars: "スター数",
      forks: "フォーク数",
      archived: "アーカイブ済み",
      pushedAt: "最終プッシュ",
      starredAt: "スターした日時",
      keptAt: "保存した日時",
      note: "個人のメモ",
    },
    presets: { all: "すべての項目", essentials: "基本情報", metrics: "数値データ" },
    size: (repositories, columns) => `リポジトリ ${repositories} 件、${columns} 列。`,
    notes: (count) => `ファイルに個人のメモが ${count} 件含まれます。`,
    omitted: (count) => `1 ファイルの上限を超えたため、${count} 件は含まれていません。`,
    skipped: (count) => `名前が無効な ${count} 件を除外しました。`,
    duplicates: (count) => `重複した ${count} 件をまとめました。`,
    invalid: (count) => `無効な数値や日付 ${count} 件を空欄にしました。`,
    shortened: (count) => `長すぎるテキスト ${count} 件を短くしました。`,
    masked: (count) => `認証情報と思われる ${count} か所を伏せました。`,
  },
  ko: {
    title: "라이브러리 데이터 내보내기",
    columns: {
      fullName: "저장소 이름",
      url: "GitHub 링크",
      description: "설명",
      language: "언어",
      topics: "토픽",
      license: "라이선스",
      stars: "스타 수",
      forks: "포크 수",
      archived: "보관됨",
      pushedAt: "마지막 푸시",
      starredAt: "스타한 시각",
      keptAt: "저장한 시각",
      note: "개인 메모",
    },
    presets: { all: "모든 항목", essentials: "기본 정보", metrics: "수치 데이터" },
    size: (repositories, columns) => `저장소 ${repositories}개, 열 ${columns}개.`,
    notes: (count) => `파일에 개인 메모 ${count}개가 들어 있습니다.`,
    omitted: (count) => `파일 하나의 한도를 넘어 저장소 ${count}개가 빠졌습니다.`,
    skipped: (count) => `이름이 잘못된 항목 ${count}개를 건너뛰었습니다.`,
    duplicates: (count) => `중복 항목 ${count}개를 합쳤습니다.`,
    invalid: (count) => `잘못된 숫자나 날짜 ${count}개를 비워 두었습니다.`,
    shortened: (count) => `너무 긴 텍스트 ${count}개를 줄였습니다.`,
    masked: (count) => `인증 정보로 보이는 내용 ${count}곳을 가렸습니다.`,
  },
};

/** The names a reader sees; unknown languages get English. The file itself is never translated. */
export function libraryDataLabels(locale?: string | null): LibraryDataLabels {
  return LABELS[resolveAwesomeReadmeLanguage(locale)];
}

/** The size of the file, then whatever is worth knowing about it. */
export function libraryDataSummaryLines(data: LibraryDataExport, locale?: string | null): string[] {
  const labels = libraryDataLabels(locale);
  const { summary, columns } = data;
  const remarks = ["notes", "omitted", "skipped", "duplicates", "invalid", "shortened", "masked"] as const;
  return [
    labels.size(summary.repositories, columns.length),
    ...remarks.filter((key) => summary[key] > 0).map((key) => labels[key](summary[key])),
  ];
}

/* ------------------------------------------------------------------ *
 * Values
 * ------------------------------------------------------------------ */

/** Old descriptions on GitHub can have several thousand characters, so only extreme texts are cut. */
const MAX_TEXT_LENGTH = 10_000;
const MAX_NAME_LENGTH = 100;
/** GitHub allows 20. */
const MAX_TOPICS = 50;

/** Code units rather than `localeCompare`, which depends on the machine. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T((?:[01]\d|2[0-3]):[0-5]\d)(:[0-5]\d)?(?:\.\d{1,9})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * The date in UTC to the second, or null. A time without a zone is refused, because its meaning would
 * depend on the machine, and so is a day the month does not have.
 */
function isoDate(value: string): string | null {
  // Almost every date is in UTC already, and a library has thousands of them.
  const common = parseUtcInstant(value);
  // Services write the start of 1970 or the year 1 for "never".
  if (common !== null) {
    if (common < 1000) return null;
    return value.length === 20 ? value : `${value.length === 10 ? `${value}T00:00:00` : value.slice(0, 19)}Z`;
  }
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const [, year, month, day, time = "00:00", seconds = ":00", zone = "Z"] = match;
  const leapDay = month === "02" && Number(year) % 4 === 0 && (Number(year) % 100 !== 0 || Number(year) % 400 === 0);
  // An impossible month has no days at all.
  if (Number(day) < 1 || Number(day) > (MONTH_DAYS[Number(month) - 1] ?? 0) + Number(leapDay)) return null;
  let date = `${year}-${month}-${day}T${time}${seconds}Z`;
  if (zone !== "Z") {
    const utc = new Date(date.slice(0, -1) + zone);
    if (utc.getTime() < 0) return null;
    date = `${utc.toISOString().slice(0, 19)}Z`;
  }
  return date > "1970-01-01T00:00:00Z" ? date : null;
}

/** What a short name becomes in the file. */
interface CleanName {
  /** Null when there is nothing to show. */
  text: string | null;
  /** The same name as a topic: commas and semicolons separate the topics in a CSV cell. */
  topic: string;
  masked: boolean;
}

/** Reads the values of one export and counts what it had to change. */
class ValueReader {
  invalid = 0;
  shortened = 0;
  masked = 0;
  /** The same few languages, licenses and topics repeat thousands of times. */
  private readonly names = new Map<string, CleanName>();

  read(record: LibraryDataRecord, column: LibraryDataColumn): LibraryDataValue {
    switch (column) {
      case "description":
        return this.text(typeof record.description === "string" ? publicLine(wellFormed(record.description)) : "");
      case "note":
        return this.text(typeof record.note === "string" ? publicBlock(record.note) : "");
      case "language":
        return this.name(record.language)?.text ?? null;
      case "license":
        return this.name(normalizeSpdxId(record.license))?.text ?? null;
      case "topics":
        return this.topics(record.topics);
      case "stars":
      case "forks":
        return this.count(record[column]);
      case "archived":
        return typeof record.archived === "boolean" ? record.archived : null;
      case "pushedAt":
      case "starredAt":
      case "keptAt":
        return this.date(record[column]);
      // Both come from the validated name.
      case "fullName":
      case "url":
        return null;
    }
  }

  private text(clean: string): string | null {
    if (clean.includes(SECRET_PLACEHOLDER)) this.masked += clean.split(SECRET_PLACEHOLDER).length - 1;
    const text = shortenPublicLine(clean, MAX_TEXT_LENGTH);
    if (text !== clean) this.shortened++;
    return text || null;
  }

  /** A short name without text when it held a credential: a masked name says nothing. */
  private name(value: unknown): CleanName | null {
    if (typeof value !== "string" || value === "") return null;
    let name = this.names.get(value);
    if (name === undefined) {
      const line = publicLine(wellFormed(value));
      const masked = line.includes(SECRET_PLACEHOLDER);
      const text = masked ? null : shortenPublicLine(line, MAX_NAME_LENGTH) || null;
      name = { text, topic: text === null ? "" : text.replace(/[\s,;]+/g, " ").trim(), masked };
      this.names.set(value, name);
    }
    // Counted every time, although it is only cleaned once.
    if (name.masked) this.masked++;
    return name;
  }

  private topics(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const topics = new Set<string>();
    for (const item of value as unknown[]) {
      const topic = this.name(item)?.topic;
      if (topic) topics.add(topic);
      if (topics.size === MAX_TOPICS) break;
    }
    return [...topics];
  }

  private count(value: unknown): number | null {
    if (value === undefined || value === null) return null;
    // `+ 0` turns a negative zero into a plain one.
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value + 0;
    this.invalid++;
    return null;
  }

  private date(value: unknown): string | null {
    if (value === undefined || value === null || value === "") return null;
    const date = typeof value === "string" ? isoDate(value.trim()) : null;
    if (date === null) this.invalid++;
    return date;
  }
}

/** Like `publicLine`, but keeps the line breaks and the indentation. */
function publicBlock(value: string): string {
  let text = wellFormed(value).replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n");
  // Most notes are plain words without hidden characters, which spares them the full rules.
  if (mayContainSecret(text)) {
    // The first pass sees credentials that span several lines, the last one those a hidden character split.
    const lines = redactForPublic(text)
      .split("\n")
      .map((line) => /^[ \t]*/.exec(line)![0] + publicLine(line));
    text = redactForPublic(lines.join("\n"));
  }
  return text
    .replace(/(?<=\S)(?:[^\S\n]{2,}|[^\S\n ])/g, " ")
    .replace(/[^\S\n]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ------------------------------------------------------------------ *
 * Table
 * ------------------------------------------------------------------ */

const isEmpty = (value: LibraryDataValue) => value === null || (Array.isArray(value) && value.length === 0);

/** The chosen fields in the order of the columns. The name is always there; unknown fields are not. */
export function libraryDataFields(fields?: readonly LibraryDataField[] | null): LibraryDataField[] {
  if (!Array.isArray(fields)) return [...LIBRARY_DATA_FIELDS];
  return LIBRARY_DATA_FIELDS.filter((field) => field === "fullName" || fields.includes(field));
}

/**
 * Builds the table. Never throws on malformed entries; it skips and counts them. Names are compared
 * without case. Of a repository that is listed twice, the first entry counts and the later ones only
 * fill its gaps.
 */
export function buildLibraryDataExport(
  records: readonly LibraryDataRecord[],
  options: LibraryDataOptions = {},
): LibraryDataExport {
  const columns: LibraryDataColumn[] = libraryDataFields(options.fields);
  if (options.includeNotes === true) columns.push("note");

  const unique = new Map<string, { fullName: string; url: string; records: LibraryDataRecord[] }>();
  let skipped = 0;
  let duplicates = 0;
  for (const record of Array.isArray(records) ? (records as readonly LibraryDataRecord[]) : []) {
    const fullName = typeof record?.fullName === "string" ? record.fullName.trim() : "";
    const url = awesomeReadmeRepoUrl(fullName);
    if (!url) {
      skipped++;
      continue;
    }
    const key = fullName.toLowerCase();
    const known = unique.get(key);
    if (known) {
      duplicates++;
      known.records.push(record);
    } else unique.set(key, { fullName, url, records: [record] });
  }

  const wanted = options.maxRepositories;
  const limit =
    typeof wanted === "number" && wanted >= 0
      ? Math.min(Math.floor(wanted), LIBRARY_DATA_MAX_REPOSITORIES)
      : LIBRARY_DATA_MAX_REPOSITORIES;
  const entries = [...unique].sort(([a], [b]) => compareText(a, b)).slice(0, limit);

  const reader = new ValueReader();
  let notes = 0;
  const rows = entries.map(([, entry]) => {
    const row: LibraryDataRow = {};
    for (const column of columns) {
      if (column === "fullName" || column === "url") {
        row[column] = entry[column];
        continue;
      }
      let value = reader.read(entry.records[0]!, column);
      for (let i = 1; i < entry.records.length && isEmpty(value); i++) {
        value = reader.read(entry.records[i]!, column);
      }
      row[column] = value;
    }
    if (row.note) notes++;
    return row;
  });

  return {
    columns,
    rows,
    summary: {
      repositories: rows.length,
      notes,
      omitted: unique.size - rows.length,
      skipped,
      duplicates,
      invalid: reader.invalid,
      shortened: reader.shortened,
      masked: reader.masked,
    },
  };
}

/* ------------------------------------------------------------------ *
 * Files
 * ------------------------------------------------------------------ */

/** Spreadsheets for East Asian languages also accept the full-width signs. */
const FORMULA_START = /^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]/;

/**
 * One cell of text by RFC 4180. A cell that a spreadsheet would run as a formula gets an apostrophe in
 * front, which marks it as text.
 */
function csvText(text: string): string {
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  // Some countries separate cells with a semicolon, so it is quoted as well.
  return /[",;\r\n]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function csvCell(value: LibraryDataValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return csvText(value);
  return typeof value === "object" ? csvText(value.join(", ")) : String(value);
}

/** RFC 4180: a header line, CRLF after every record, and quotes where a cell needs them. */
export function formatLibraryDataCsv({ columns, rows }: LibraryDataExport): string {
  const lines = [columns.join(",")];
  for (const row of rows) {
    let line = "";
    for (let i = 0; i < columns.length; i++) line += (i > 0 ? "," : "") + csvCell(row[columns[i]!]);
    lines.push(line);
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** Every row has all columns, in the order of `columns`. What is unknown is `null`, or `[]` for topics. */
export function formatLibraryDataJson({ columns, rows, summary }: LibraryDataExport): string {
  const file = {
    schema: LIBRARY_DATA_SCHEMA,
    version: LIBRARY_DATA_SCHEMA_VERSION,
    columns,
    count: summary.repositories,
    omitted: summary.omitted,
    repositories: rows,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export function formatLibraryDataExport(data: LibraryDataExport, format: LibraryDataFormat): string {
  return format === "json" ? formatLibraryDataJson(data) : formatLibraryDataCsv(data);
}

/** `asterism-stars-YYYYMMDD.csv`, with the day of the given date in the reader's time zone. */
export function libraryDataFilename(format: LibraryDataFormat, date: Date): string {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0"))
    .join("");
  return `asterism-stars${/^\d{8}$/.test(day) ? `-${day}` : ""}.${format === "json" ? "json" : "csv"}`;
}
