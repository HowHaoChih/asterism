/**
 * Snapshot diff engine: compares the state the reader has now with the state
 * inside a backup file or an import, before anything is restored.
 *
 * Pure and dependency free: no DOM, no I/O, and no function mutates its
 * input. Repository full names and curator logins are compared ignoring case,
 * every list in the report is sorted so the same input always produces the
 * same output, and the private notes of the reader are only ever counted -
 * never copied into the report.
 *
 * The risk grade is what the reader actually wants to know before pressing
 * "restore":
 * - `no_change`    both snapshots are the same.
 * - `safe`         something is added, but no star, note or rule is lost or replaced.
 * - `moderate`     a few stars, notes or rules would be overwritten.
 * - `destructive`  a large number of stars, notes or rules would be lost.
 */
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** How dangerous the restore would be. */
export type SnapshotDiffRisk = "no_change" | "safe" | "moderate" | "destructive";

/**
 * The part of a stored snapshot that can be compared. Anything may be
 * missing: an old backup simply has fewer fields.
 */
export interface StateSnapshotComparable {
  /** Starred repositories, either as a map of full names or as a list. */
  repos?: Readonly<Record<string, { fullName?: string }>> | readonly string[];
  /** Per repository decision, note and tags, keyed by repository full name. */
  decisions?: Readonly<
    Record<string, { decision?: string; note?: string; tags?: readonly string[] }>
  >;
  /** Followed curators, either as logins or as objects with a login. */
  tastemakers?: readonly (string | { login: string })[];
  /** Local auto-curation rules. */
  curationRules?: readonly { id: string; name?: string; enabled?: boolean }[];
  /** Saved collections and the repositories they hold. */
  collections?: readonly { id: string; name?: string; repoFullNames?: readonly string[] }[];
}

/** What a restore would change. Private note text never appears here. */
export interface StateSnapshotDiffReport {
  risk: SnapshotDiffRisk;
  stars: { added: string[]; removed: string[]; unchangedCount: number };
  notes: { addedCount: number; removedCount: number; modifiedCount: number };
  tags: { reposWithTagChanges: number };
  tastemakers: { added: string[]; removed: string[]; unchangedCount: number };
  curationRules: { addedIds: string[]; removedIds: string[]; modifiedIds: string[] };
  collections: { addedIds: string[]; removedIds: string[]; modifiedIds: string[] };
  summaryLine: string;
}

/** A restore that drops at least this many stars is destructive. */
export const SNAPSHOT_DIFF_DESTRUCTIVE_STARS = 10;
/** A restore that drops at least this many notes is destructive. */
export const SNAPSHOT_DIFF_DESTRUCTIVE_NOTES = 3;
/** A restore that drops at least this many rules is destructive. */
export const SNAPSHOT_DIFF_DESTRUCTIVE_RULES = 3;

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

const UNSAFE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Entries read from one list or one record. */
const MAX_ITEMS = 20_000;
/** Tags per repository. */
const MAX_TAGS = 50;
/** Length of a name or a label. */
const MAX_LABEL_LENGTH = 200;
/**
 * Length of a private note. Notes are never copied out of here, but a note
 * longer than this is truncated before it is compared so that one very long
 * note cannot slow the comparison down.
 */
const MAX_NOTE_LENGTH = 8_000;

/* ------------------------------------------------------------------ *
 * Reading untrusted snapshots
 * ------------------------------------------------------------------ */

type UnknownRecord = Record<string, unknown>;

/**
 * Marks a property that could not be read at all. A throwing getter or a
 * proxy that refuses to be inspected must not take the whole comparison
 * down, so every read is guarded.
 */
const FAILED = Object.freeze({ marker: "failed" });

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads one own property. Only own properties count, so a polluted
 * prototype cannot supply a value.
 */
function readOwn(record: UnknownRecord, key: string): unknown {
  try {
    if (!Object.hasOwn(record, key)) return undefined;
    return record[key];
  } catch {
    return FAILED;
  }
}

/** Own enumerable keys, without the ones that could pollute a prototype. */
function ownKeys(record: UnknownRecord): string[] {
  try {
    return Object.keys(record).filter((key) => !UNSAFE_KEYS.has(key));
  } catch {
    return [];
  }
}

/** Case insensitive form used for every comparison. */
function fold(value: string): string {
  return value.trim().toLowerCase();
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function label(value: unknown): string {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  return raw.length > MAX_LABEL_LENGTH ? raw.slice(0, MAX_LABEL_LENGTH) : raw;
}

/** A private note, capped. The text itself never leaves this function. */
function noteText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.length > MAX_NOTE_LENGTH ? value.slice(0, MAX_NOTE_LENGTH) : value;
}

/** The entries of a list, without copying the list itself. */
function listEntries(raw: unknown, limit: number): readonly unknown[] {
  if (!Array.isArray(raw)) return [];
  const list = raw as readonly unknown[];
  const count = Math.min(list.length, limit);
  return count === list.length ? list : list.slice(0, count);
}

/* ------------------------------------------------------------------ *
 * Normalizing one snapshot
 * ------------------------------------------------------------------ */

interface DecisionInfo {
  /** Keep or discard, folded for comparison. */
  decision: string;
  /** The private note. Compared, never reported. */
  note: string;
  /** Tags of the repository, folded, sorted and without duplicates. */
  tags: string[];
}

interface RuleInfo {
  name: string;
  enabled: boolean;
}

interface CollectionInfo {
  name: string;
  /** Repositories of the collection, folded, sorted and without duplicates. */
  repos: string[];
}

interface NormalizedSnapshot {
  /** Folded full name -> the spelling to show. */
  repos: Map<string, string>;
  /** Folded repository full name -> decision record. */
  decisions: Map<string, DecisionInfo>;
  /** Folded login -> the spelling to show. */
  tastemakers: Map<string, string>;
  rules: Map<string, RuleInfo>;
  collections: Map<string, CollectionInfo>;
}

function emptySnapshot(): NormalizedSnapshot {
  return {
    repos: new Map(),
    decisions: new Map(),
    tastemakers: new Map(),
    rules: new Map(),
    collections: new Map(),
  };
}

/**
 * Keeps one spelling per folded key. When two spellings fold to the same
 * key, the smallest one wins, so the result does not depend on the order the
 * entries happen to have in.
 */
function remember(target: Map<string, string>, folded: string, spelling: string): void {
  const existing = target.get(folded);
  if (existing === undefined || spelling < existing) target.set(folded, spelling);
}

function normalizeRepos(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();
  try {
    if (Array.isArray(raw)) {
      for (const entry of listEntries(raw, MAX_ITEMS)) {
        if (typeof entry !== "string") continue;
        const folded = fold(entry);
        if (folded) remember(out, folded, entry.trim());
      }
      return out;
    }
    if (!isRecord(raw)) return out;
    for (const key of ownKeys(raw)) {
      let value: unknown;
      try {
        // The key comes from Object.keys, so it is an own property already.
        value = raw[key];
      } catch {
        continue;
      }
      let name = key;
      if (isRecord(value)) {
        const fullName = readOwn(value, "fullName");
        if (fullName === FAILED) continue;
        const candidate = label(fullName);
        if (candidate) name = candidate;
      } else if (typeof value === "string") {
        const candidate = value.trim();
        if (candidate) name = candidate;
      }
      const folded = fold(name);
      if (folded) remember(out, folded, name);
    }
  } catch {
    // A snapshot that cannot be read is treated as an empty one.
  }
  return out;
}

/** Tags and repository lists: folded, without duplicates, sorted. */
function normalizeTagList(raw: unknown, limit: number): string[] {
  const seen = new Set<string>();
  for (const entry of listEntries(raw, limit)) {
    if (typeof entry !== "string") continue;
    const folded = fold(entry);
    if (folded) seen.add(folded);
  }
  return [...seen].sort();
}

function normalizeDecisions(raw: unknown): Map<string, DecisionInfo> {
  const out = new Map<string, DecisionInfo>();
  if (!isRecord(raw)) return out;
  for (const key of ownKeys(raw)) {
    const value = readOwn(raw, key);
    if (value === FAILED || !isRecord(value)) continue;
    const folded = fold(key);
    if (!folded || out.has(folded)) continue;
    const decision = readOwn(value, "decision");
    const note = readOwn(value, "note");
    const tags = readOwn(value, "tags");
    if (decision === FAILED || note === FAILED || tags === FAILED) continue;
    out.set(folded, {
      decision: fold(text(decision)),
      note: noteText(note),
      tags: normalizeTagList(tags, MAX_TAGS),
    });
  }
  return out;
}

function normalizeTastemakers(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of listEntries(raw, MAX_ITEMS)) {
    let login: string;
    if (typeof entry === "string") {
      login = entry;
    } else if (isRecord(entry)) {
      const read = readOwn(entry, "login");
      if (read === FAILED) continue;
      login = text(read);
    } else {
      continue;
    }
    const folded = fold(login);
    if (!folded || UNSAFE_KEYS.has(folded)) continue;
    remember(out, folded, login.trim());
  }
  return out;
}

function normalizeRules(raw: unknown): Map<string, RuleInfo> {
  const out = new Map<string, RuleInfo>();
  for (const entry of listEntries(raw, MAX_ITEMS)) {
    if (!isRecord(entry)) continue;
    const id = readOwn(entry, "id");
    if (id === FAILED) continue;
    const ruleId = label(id);
    if (!ruleId || UNSAFE_KEYS.has(ruleId) || out.has(ruleId)) continue;
    const name = readOwn(entry, "name");
    const enabled = readOwn(entry, "enabled");
    if (name === FAILED || enabled === FAILED) continue;
    out.set(ruleId, { name: label(name), enabled: enabled === true });
  }
  return out;
}

function normalizeCollections(raw: unknown): Map<string, CollectionInfo> {
  const out = new Map<string, CollectionInfo>();
  for (const entry of listEntries(raw, MAX_ITEMS)) {
    if (!isRecord(entry)) continue;
    const id = readOwn(entry, "id");
    if (id === FAILED) continue;
    const collectionId = label(id);
    if (!collectionId || UNSAFE_KEYS.has(collectionId) || out.has(collectionId)) continue;
    const name = readOwn(entry, "name");
    const repos = readOwn(entry, "repoFullNames");
    if (name === FAILED || repos === FAILED) continue;
    out.set(collectionId, {
      name: label(name),
      repos: normalizeTagList(repos, MAX_ITEMS),
    });
  }
  return out;
}

function normalizeSnapshot(snapshot: StateSnapshotComparable | null | undefined): NormalizedSnapshot {
  if (!isRecord(snapshot)) return emptySnapshot();
  const repos = readOwn(snapshot, "repos");
  const decisions = readOwn(snapshot, "decisions");
  const tastemakers = readOwn(snapshot, "tastemakers");
  const rules = readOwn(snapshot, "curationRules");
  const collections = readOwn(snapshot, "collections");
  return {
    repos: repos === FAILED ? new Map() : normalizeRepos(repos),
    decisions: decisions === FAILED ? new Map() : normalizeDecisions(decisions),
    tastemakers: tastemakers === FAILED ? new Map() : normalizeTastemakers(tastemakers),
    rules: rules === FAILED ? new Map() : normalizeRules(rules),
    collections: collections === FAILED ? new Map() : normalizeCollections(collections),
  };
}

/* ------------------------------------------------------------------ *
 * Sorting
 * ------------------------------------------------------------------ */

/** Alphabetical order that does not depend on the order of the input. */
function compareSpelling(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  if (a !== b) return a < b ? -1 : 1;
  return 0;
}

/** Identifiers are compared exactly, so they are sorted exactly as well. */
function compareId(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Summary
 * ------------------------------------------------------------------ */

type ClauseKind =
  | "starsAdded"
  | "starsRemoved"
  | "notesAdded"
  | "notesModified"
  | "notesRemoved"
  | "tagChanges"
  | "tastemakersAdded"
  | "tastemakersRemoved"
  | "rulesAdded"
  | "rulesRemoved"
  | "rulesModified"
  | "collectionsAdded"
  | "collectionsRemoved"
  | "collectionsModified";

interface SummaryFacts {
  starsAdded: number;
  starsRemoved: number;
  notesAdded: number;
  notesModified: number;
  notesRemoved: number;
  tagChanges: number;
  tastemakersAdded: number;
  tastemakersRemoved: number;
  rulesAdded: number;
  rulesRemoved: number;
  rulesModified: number;
  collectionsAdded: number;
  collectionsRemoved: number;
  collectionsModified: number;
}

interface SummaryFormat {
  clauses: Record<ClauseKind, (count: number) => string>;
  join: (parts: string[]) => string;
  noChange: string;
  prefix: string;
  plainSuffix: string;
  safeSuffix: string;
  destructiveSuffix: string;
}

const SUMMARY_FORMATS: Record<SupportedLocale, SummaryFormat> = {
  "zh-TW": {
    clauses: {
      starsAdded: (n) => `新增 ${n} 顆星標`,
      starsRemoved: (n) => `移除 ${n} 顆星標`,
      notesAdded: (n) => `新增 ${n} 條筆記`,
      notesModified: (n) => `變更 ${n} 條筆記`,
      notesRemoved: (n) => `移除 ${n} 條筆記`,
      tagChanges: (n) => `${n} 個儲存庫的標籤有變動`,
      tastemakersAdded: (n) => `新增 ${n} 位伯樂`,
      tastemakersRemoved: (n) => `移除 ${n} 位伯樂`,
      rulesAdded: (n) => `新增 ${n} 條自動策展規則`,
      rulesRemoved: (n) => `移除 ${n} 條自動策展規則`,
      rulesModified: (n) => `變更 ${n} 條自動策展規則`,
      collectionsAdded: (n) => `新增 ${n} 個合集`,
      collectionsRemoved: (n) => `移除 ${n} 個合集`,
      collectionsModified: (n) => `變更 ${n} 個合集`,
    },
    join: (parts) => parts.join("、"),
    noChange: "比對完成：兩份快照完全相同，沒有任何變更。",
    prefix: "比對完成：",
    plainSuffix: "。",
    safeSuffix: "，星標、筆記與規則都沒有遺失。",
    destructiveSuffix: "，屬於破壞性變更，請先確認備份內容再還原。",
  },
  "zh-CN": {
    clauses: {
      starsAdded: (n) => `新增 ${n} 颗星标`,
      starsRemoved: (n) => `移除 ${n} 颗星标`,
      notesAdded: (n) => `新增 ${n} 条笔记`,
      notesModified: (n) => `变更 ${n} 条笔记`,
      notesRemoved: (n) => `移除 ${n} 条笔记`,
      tagChanges: (n) => `${n} 个存储库的标签有变动`,
      tastemakersAdded: (n) => `新增 ${n} 位伯乐`,
      tastemakersRemoved: (n) => `移除 ${n} 位伯乐`,
      rulesAdded: (n) => `新增 ${n} 条自动策展规则`,
      rulesRemoved: (n) => `移除 ${n} 条自动策展规则`,
      rulesModified: (n) => `变更 ${n} 条自动策展规则`,
      collectionsAdded: (n) => `新增 ${n} 个合集`,
      collectionsRemoved: (n) => `移除 ${n} 个合集`,
      collectionsModified: (n) => `变更 ${n} 个合集`,
    },
    join: (parts) => parts.join("、"),
    noChange: "比对完成：两份快照完全相同，没有任何变更。",
    prefix: "比对完成：",
    plainSuffix: "。",
    safeSuffix: "，星标、笔记与规则都没有丢失。",
    destructiveSuffix: "，属于破坏性变更，请先确认备份内容再还原。",
  },
  en: {
    clauses: {
      starsAdded: (n) => `${n} stars added`,
      starsRemoved: (n) => `${n} stars removed`,
      notesAdded: (n) => `${n} notes added`,
      notesModified: (n) => `${n} notes changed`,
      notesRemoved: (n) => `${n} notes removed`,
      tagChanges: (n) => `tags changed on ${n} repositor${n === 1 ? "y" : "ies"}`,
      tastemakersAdded: (n) => `${n} tastemaker${n === 1 ? "" : "s"} added`,
      tastemakersRemoved: (n) => `${n} tastemaker${n === 1 ? "" : "s"} removed`,
      rulesAdded: (n) => `${n} curation rule${n === 1 ? "" : "s"} added`,
      rulesRemoved: (n) => `${n} curation rule${n === 1 ? "" : "s"} removed`,
      rulesModified: (n) => `${n} curation rule${n === 1 ? "" : "s"} changed`,
      collectionsAdded: (n) => `${n} collection${n === 1 ? "" : "s"} added`,
      collectionsRemoved: (n) => `${n} collection${n === 1 ? "" : "s"} removed`,
      collectionsModified: (n) => `${n} collection${n === 1 ? "" : "s"} changed`,
    },
    join: (parts) =>
      parts.length < 2
        ? parts.join("")
        : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`,
    noChange: "Comparison complete: both snapshots are identical, nothing changes.",
    prefix: "Comparison complete: ",
    plainSuffix: ".",
    safeSuffix: ". No stars, notes or rules are lost.",
    destructiveSuffix: ". This is a destructive change; check the backup before restoring.",
  },
  ja: {
    clauses: {
      starsAdded: (n) => `スター${n}件を追加`,
      starsRemoved: (n) => `スター${n}件を削除`,
      notesAdded: (n) => `メモ${n}件を追加`,
      notesModified: (n) => `メモ${n}件を変更`,
      notesRemoved: (n) => `メモ${n}件を削除`,
      tagChanges: (n) => `${n}件のタグを変更`,
      tastemakersAdded: (n) => `テイスティメーカー${n}人を追加`,
      tastemakersRemoved: (n) => `テイスティメーカー${n}人を削除`,
      rulesAdded: (n) => `自動キュレーションルール${n}件を追加`,
      rulesRemoved: (n) => `自動キュレーションルール${n}件を削除`,
      rulesModified: (n) => `自動キュレーションルール${n}件を変更`,
      collectionsAdded: (n) => `コレクション${n}件を追加`,
      collectionsRemoved: (n) => `コレクション${n}件を削除`,
      collectionsModified: (n) => `コレクション${n}件を変更`,
    },
    join: (parts) => parts.join("、"),
    noChange: "比較完了：2つのスナップショットは同一で、変更はありません。",
    prefix: "比較完了：",
    plainSuffix: "。",
    safeSuffix: "。スター・メモ・ルールはいずれも失われません。",
    destructiveSuffix: "。破壊的な変更です。復元前にバックアップの内容を確認してください。",
  },
  ko: {
    clauses: {
      starsAdded: (n) => `스타 ${n}개 추가`,
      starsRemoved: (n) => `스타 ${n}개 제거`,
      notesAdded: (n) => `노트 ${n}개 추가`,
      notesModified: (n) => `노트 ${n}개 변경`,
      notesRemoved: (n) => `노트 ${n}개 제거`,
      tagChanges: (n) => `저장소 ${n}개의 태그 변경`,
      tastemakersAdded: (n) => `테이스메이커 ${n}명 추가`,
      tastemakersRemoved: (n) => `테이스메이커 ${n}명 제거`,
      rulesAdded: (n) => `자동 큐레이션 규칙 ${n}개 추가`,
      rulesRemoved: (n) => `자동 큐레이션 규칙 ${n}개 제거`,
      rulesModified: (n) => `자동 큐레이션 규칙 ${n}개 변경`,
      collectionsAdded: (n) => `컬렉션 ${n}개 추가`,
      collectionsRemoved: (n) => `컬렉션 ${n}개 제거`,
      collectionsModified: (n) => `컬렉션 ${n}개 변경`,
    },
    join: (parts) =>
      parts.length < 2
        ? parts.join("")
        : `${parts.slice(0, -1).join(", ")} 및 ${parts[parts.length - 1]}`,
    noChange: "비교 완료: 두 스냅샷이 동일하며 변경 사항이 없습니다.",
    prefix: "비교 완료: ",
    plainSuffix: ".",
    safeSuffix: ". 스타, 노트, 규칙이 손실되지 않습니다.",
    destructiveSuffix: ". 파괴적인 변경입니다. 복원 전에 백업 내용을 확인하세요.",
  },
};

const CLAUSE_ORDER: readonly ClauseKind[] = [
  "starsAdded",
  "starsRemoved",
  "notesAdded",
  "notesModified",
  "notesRemoved",
  "tagChanges",
  "tastemakersAdded",
  "tastemakersRemoved",
  "rulesAdded",
  "rulesRemoved",
  "rulesModified",
  "collectionsAdded",
  "collectionsRemoved",
  "collectionsModified",
];

function buildSummary(
  locale: SupportedLocale,
  risk: SnapshotDiffRisk,
  facts: SummaryFacts,
): string {
  const format = SUMMARY_FORMATS[locale];
  const parts: string[] = [];
  for (const kind of CLAUSE_ORDER) {
    const count = facts[kind];
    if (count > 0) parts.push(format.clauses[kind](count));
  }
  if (risk === "no_change" || parts.length === 0) return format.noChange;
  const body = format.join(parts);
  if (risk === "safe") return `${format.prefix}${body}${format.safeSuffix}`;
  if (risk === "destructive") {
    return `${format.prefix}${body}${format.destructiveSuffix}`;
  }
  return `${format.prefix}${body}${format.plainSuffix}`;
}

/* ------------------------------------------------------------------ *
 * The diff
 * ------------------------------------------------------------------ */

/**
 * Compares the snapshot the reader has now (`current`) with the snapshot in
 * a backup or import (`incoming`) and reports what a restore would change.
 *
 * `current` is what is kept, `incoming` is what a restore would put in
 * place: a star listed only in `incoming` is one the restore adds, a star
 * listed only in `current` is one the restore loses.
 *
 * The result is deterministic: the same input always produces the same
 * report, and the lists in it are sorted.
 */
export function computeStateSnapshotDiff(
  current: StateSnapshotComparable | null | undefined,
  incoming: StateSnapshotComparable | null | undefined,
  locale?: string,
): StateSnapshotDiffReport {
  const before = normalizeSnapshot(current);
  const after = normalizeSnapshot(incoming);

  /* Stars. */
  const starAdded: string[] = [];
  const starRemoved: string[] = [];
  let starUnchanged = 0;
  for (const [key, spelling] of after.repos) {
    if (before.repos.has(key)) starUnchanged++;
    else starAdded.push(spelling);
  }
  for (const [key, spelling] of before.repos) {
    if (!after.repos.has(key)) starRemoved.push(spelling);
  }
  starAdded.sort(compareSpelling);
  starRemoved.sort(compareSpelling);

  /* Notes. Only counts: the text of a note never leaves this function. */
  let notesAdded = 0;
  let notesRemoved = 0;
  let notesModified = 0;
  let tagChanges = 0;
  for (const [key, info] of after.decisions) {
    const previous = before.decisions.get(key);
    if (!previous) {
      notesAdded++;
      continue;
    }
    if (previous.decision !== info.decision || previous.note !== info.note) notesModified++;
    if (!sameList(previous.tags, info.tags)) tagChanges++;
  }
  for (const key of before.decisions.keys()) {
    if (!after.decisions.has(key)) notesRemoved++;
  }

  /* Curators. */
  const makerAdded: string[] = [];
  const makerRemoved: string[] = [];
  let makerUnchanged = 0;
  for (const [key, spelling] of after.tastemakers) {
    if (before.tastemakers.has(key)) makerUnchanged++;
    else makerAdded.push(spelling);
  }
  for (const [key, spelling] of before.tastemakers) {
    if (!after.tastemakers.has(key)) makerRemoved.push(spelling);
  }
  makerAdded.sort(compareSpelling);
  makerRemoved.sort(compareSpelling);

  /* Curation rules. */
  const ruleAdded: string[] = [];
  const ruleRemoved: string[] = [];
  const ruleModified: string[] = [];
  for (const [id, info] of after.rules) {
    const previous = before.rules.get(id);
    if (!previous) ruleAdded.push(id);
    else if (previous.name !== info.name || previous.enabled !== info.enabled) ruleModified.push(id);
  }
  for (const id of before.rules.keys()) {
    if (!after.rules.has(id)) ruleRemoved.push(id);
  }
  ruleAdded.sort(compareId);
  ruleRemoved.sort(compareId);
  ruleModified.sort(compareId);

  /* Collections. */
  const collectionAdded: string[] = [];
  const collectionRemoved: string[] = [];
  const collectionModified: string[] = [];
  for (const [id, info] of after.collections) {
    const previous = before.collections.get(id);
    if (!previous) collectionAdded.push(id);
    else if (previous.name !== info.name || !sameList(previous.repos, info.repos)) {
      collectionModified.push(id);
    }
  }
  for (const id of before.collections.keys()) {
    if (!after.collections.has(id)) collectionRemoved.push(id);
  }
  collectionAdded.sort(compareId);
  collectionRemoved.sort(compareId);
  collectionModified.sort(compareId);

  const facts: SummaryFacts = {
    starsAdded: starAdded.length,
    starsRemoved: starRemoved.length,
    notesAdded,
    notesModified,
    notesRemoved,
    tagChanges,
    tastemakersAdded: makerAdded.length,
    tastemakersRemoved: makerRemoved.length,
    rulesAdded: ruleAdded.length,
    rulesRemoved: ruleRemoved.length,
    rulesModified: ruleModified.length,
    collectionsAdded: collectionAdded.length,
    collectionsRemoved: collectionRemoved.length,
    collectionsModified: collectionModified.length,
  };

  const changed =
    facts.starsAdded > 0 ||
    facts.starsRemoved > 0 ||
    facts.notesAdded > 0 ||
    facts.notesModified > 0 ||
    facts.notesRemoved > 0 ||
    facts.tagChanges > 0 ||
    facts.tastemakersAdded > 0 ||
    facts.tastemakersRemoved > 0 ||
    facts.rulesAdded > 0 ||
    facts.rulesRemoved > 0 ||
    facts.rulesModified > 0 ||
    facts.collectionsAdded > 0 ||
    facts.collectionsRemoved > 0 ||
    facts.collectionsModified > 0;

  // A changed note or rule replaces what the reader has now, so it is not safe.
  // The grade counts stars, notes and rules: a lost collection is reported
  // in the summary but does not raise the grade on its own.
  let risk: SnapshotDiffRisk;
  if (!changed) {
    risk = "no_change";
  } else if (
    facts.starsRemoved === 0 &&
    facts.notesRemoved === 0 &&
    facts.notesModified === 0 &&
    facts.rulesRemoved === 0 &&
    facts.rulesModified === 0
  ) {
    risk = "safe";
  } else if (
    facts.starsRemoved >= SNAPSHOT_DIFF_DESTRUCTIVE_STARS ||
    facts.notesRemoved >= SNAPSHOT_DIFF_DESTRUCTIVE_NOTES ||
    facts.rulesRemoved >= SNAPSHOT_DIFF_DESTRUCTIVE_RULES
  ) {
    risk = "destructive";
  } else {
    risk = "moderate";
  }

  return {
    risk,
    stars: { added: starAdded, removed: starRemoved, unchangedCount: starUnchanged },
    notes: { addedCount: notesAdded, removedCount: notesRemoved, modifiedCount: notesModified },
    tags: { reposWithTagChanges: tagChanges },
    tastemakers: { added: makerAdded, removed: makerRemoved, unchangedCount: makerUnchanged },
    curationRules: {
      addedIds: ruleAdded,
      removedIds: ruleRemoved,
      modifiedIds: ruleModified,
    },
    collections: {
      addedIds: collectionAdded,
      removedIds: collectionRemoved,
      modifiedIds: collectionModified,
    },
    summaryLine: buildSummary(normalizeLocale(locale), risk, facts),
  };
}
