/**
 * Daily curator brief: what is worth doing in the library today, in three actions at most.
 *
 * Pure and deterministic: with a fixed `referenceDate` and `utcOffsetMinutes` the brief depends on
 * the set of records only, never on their order, the machine's time zone or its locale. Where many
 * projects are equally urgent the day decides, so an ignored suggestion does not return every
 * morning.
 *
 * The engine hears whether a project has a note, never what it says. The Markdown summary is built
 * from counts and the engine's own wording, so no project name can be in it.
 */
import { parseCurationHabitTimestamp } from "./curationHabitGoals.ts";
import { parseRepoFullName } from "./graphql.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import type { RepoUsageStatus } from "./smartLists.ts";
import { buildSpacedReviewPlan, type SpacedReviewItemInput } from "./spacedReview.ts";
import type { DecisionKind } from "./types.ts";

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** One saved project. Anything but the name may be missing, which means "not known". */
export interface DailyBriefRepoInput {
  /** `owner/name`; matched case-insensitively. */
  fullName: string;
  starredAt?: string | null;
  keptAt?: string | null;
  archived?: boolean | null;
  pushedAt?: string | null;
  /** SPDX id. An empty string means that GitHub recognizes none. */
  license?: string | null;
  latestRelease?: {
    publishedAt?: string | null;
    /** A major version, or notes that announce breaking changes. */
    isMajor?: boolean | null;
  } | null;
  /** 0-100, see `scoreRepoVitality`. */
  vitalityScore?: number | null;
  usageStatus?: RepoUsageStatus | null;
  /** A skipped project was put aside on purpose, so the brief leaves it alone. */
  decision?: DecisionKind | null;
  /** Whether the reader wrote down why the project is here. Never the text itself. */
  hasNote?: boolean | null;
}

export interface DailyBriefQueueInput {
  fullName: string;
  status: "queued" | "reading" | "done";
  addedAt?: string | null;
  updatedAt?: string | null;
}

export interface DailyBriefSnapshot {
  repos?: readonly (DailyBriefRepoInput | null | undefined)[] | null;
  queue?: readonly (DailyBriefQueueInput | null | undefined)[] | null;
  /** The projects in spaced review, with their stored state if there is any. */
  reviews?: readonly SpacedReviewItemInput[] | null;
}

export interface DailyBriefOptions {
  /** Defaults to the current time, also when it cannot be read as a date. */
  referenceDate?: Date | string | number | null;
  /** Minutes east of UTC, e.g. 480 in Taipei. Decides where the day begins. Defaults to 0. */
  utcOffsetMinutes?: number | null;
  /** When the facts about the projects were recorded, if not today. The demo snapshot is older. */
  recordedAt?: Date | string | number | null;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export const DAILY_BRIEF_ACTION_KINDS = [
  "archived",
  "release",
  "review",
  "read",
  "license",
  "maintenance",
  "note",
] as const;
export type DailyBriefActionKind = (typeof DAILY_BRIEF_ACTION_KINDS)[number];

export const DAILY_BRIEF_ALERT_KINDS = ["archived", "release", "maintenance", "license"] as const;
export type DailyBriefAlertKind = (typeof DAILY_BRIEF_ALERT_KINDS)[number];

/** How close the reader is to the project; the closest one counts. */
export type DailyBriefRelation = "using" | "trying" | "reading" | "saved";

export type DailyBriefReasonCode =
  | "archived"
  | "released"
  | "review_overdue"
  | "review_today"
  | "in_progress"
  | "waiting"
  | "no_license"
  | "no_push"
  | "weak_vitality"
  | "no_note";

export interface DailyBriefAction {
  /** Stable for one project and kind. */
  id: string;
  kind: DailyBriefActionKind;
  /** The project to begin with. */
  repo: string;
  /** Projects the action covers; only reviews come in groups. */
  count: number;
  reason: {
    code: DailyBriefReasonCode;
    /** Days, or the score for `weak_vitality`. Null when there is no figure. */
    value: number | null;
  };
  relation: DailyBriefRelation;
  minutes: number;
}

export interface DailyBriefAlert {
  kind: DailyBriefAlertKind;
  count: number;
  /** How many of them the reader uses. */
  inUse: number;
}

export interface DailyBrief {
  /** `empty`: nothing is saved yet. `clear`: nothing needs attention. */
  status: "plan" | "clear" | "empty";
  /** The local calendar day, `YYYY-MM-DD`. */
  date: string;
  /** Distinct saved projects. */
  projectCount: number;
  /** Most important first, each about another project. */
  actions: DailyBriefAction[];
  /** The sum of the actions. */
  estimatedMinutes: number;
  reviews: { overdue: number; dueToday: number };
  queue: { waiting: number; reading: number };
  /** Only kinds with at least one project. */
  alerts: DailyBriefAlert[];
  /** An older project to look at again, another one every day. */
  revisit: { repo: string; savedDaysAgo: number | null } | null;
  /** Records left out because they do not name a repository. */
  skipped: number;
}

export const DAILY_BRIEF_ACTION_LIMIT = 3;
/** A release is news for this long. */
export const DAILY_BRIEF_RELEASE_DAYS = 14;
/** Days without a push after which a project counts as unmaintained. */
export const DAILY_BRIEF_STALE_DAYS = 365;
/** Vitality scores below this one count as weak. */
export const DAILY_BRIEF_WEAK_VITALITY = 35;
/** After this many days nobody remembers why a project was saved. */
export const DAILY_BRIEF_NOTE_DAYS = 14;
/** A project has to be this old to be a rediscovery. */
export const DAILY_BRIEF_REVISIT_DAYS = 30;

const MINUTES: Record<Exclude<DailyBriefActionKind, "review">, number> = {
  archived: 10,
  release: 10,
  read: 25,
  license: 5,
  maintenance: 5,
  note: 5,
};
const MINUTES_PER_REVIEW = 3;
/** More reviews than this are not planned for one day. */
const REVIEWS_PER_DAY = 5;

/** Priorities by closeness: saved, being tried or read, in use. */
const PRIORITY: Record<DailyBriefAlertKind, readonly [number, number, number]> = {
  archived: [35, 75, 100],
  release: [45, 60, 90],
  license: [10, 40, 58],
  maintenance: [20, 50, 57],
};
const PRIORITY_REVIEW_OVERDUE = 80;
const PRIORITY_REVIEW_TODAY = 70;
const PRIORITY_READING = 65;
const PRIORITY_WAITING = 52;
const PRIORITY_NOTE = 42;

// ---------------------------------------------------------------------------
// Reading values
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const MAX_DATE_MS = 8.64e15;
/** GitHub opened in 2008. Earlier dates are placeholders such as 1970-01-01. */
const FIRST_MS = Date.UTC(2008, 0, 1);

interface Clock {
  nowMs: number;
  offsetMs: number;
  today: number;
}

function momentOf(value: Date | string | number | null | undefined): number | null {
  const ms =
    value instanceof Date ? value.getTime() : typeof value === "number" ? value : parseCurationHabitTimestamp(value);
  return ms !== null && Math.abs(ms) <= MAX_DATE_MS - DAY_MS ? ms : null;
}

function clockAt(nowMs: number, utcOffsetMinutes: number | null | undefined): Clock {
  // UTC-12 to UTC+14 are the offsets in use.
  const minutes =
    typeof utcOffsetMinutes === "number" && Number.isFinite(utcOffsetMinutes)
      ? Math.min(840, Math.max(-720, utcOffsetMinutes))
      : 0;
  const offsetMs = minutes * 60_000;
  return { nowMs, offsetMs, today: Math.floor((nowMs + offsetMs) / DAY_MS) };
}

/** Calendar days since the instant, or null for one that cannot have happened. */
function daysSince(value: unknown, { nowMs, offsetMs, today }: Clock): number | null {
  const ms = parseCurationHabitTimestamp(value);
  // A day of tolerance covers clocks that run ahead; what lies in it counts as now.
  if (ms === null || ms < FIRST_MS || ms > nowMs + DAY_MS) return null;
  return today - Math.floor((Math.min(ms, nowMs) + offsetMs) / DAY_MS);
}

function minOf(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.min(a, b);
}

function maxOf(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.max(a, b);
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function nameOf(record: { fullName?: unknown } | null | undefined): string | null {
  const name = typeof record?.fullName === "string" ? record.fullName.trim() : "";
  return parseRepoFullName(name) ? name : null;
}

/** One project with its usable values only. Null means "not known". */
interface Project {
  key: string;
  fullName: string;
  /** Days since it was saved first. */
  savedDays: number | null;
  archived: boolean;
  pushedDays: number | null;
  /** Null unknown, false none. */
  licensed: boolean | null;
  /** Days since the newest major release. */
  majorDays: number | null;
  vitality: number | null;
  using: boolean;
  trying: boolean;
  skipped: boolean;
  hasNote: boolean | null;
}

function readProject(repo: DailyBriefRepoInput, fullName: string, clock: Clock, recorded: Clock): Project {
  const { license, vitalityScore: score, latestRelease: release } = repo;
  return {
    key: fullName.toLowerCase(),
    fullName,
    savedDays: maxOf(daysSince(repo.starredAt, clock), daysSince(repo.keptAt, clock)),
    archived: repo.archived === true,
    pushedDays: daysSince(repo.pushedAt, recorded),
    licensed: typeof license === "string" ? license.trim() !== "" : null,
    majorDays: release?.isMajor === true ? daysSince(release.publishedAt, recorded) : null,
    vitality: typeof score === "number" && score >= 0 && score <= 100 ? Math.round(score) : null,
    using: repo.usageStatus === "using",
    trying: repo.usageStatus === "want-to-try",
    skipped: repo.decision === "skip",
    hasNote: typeof repo.hasNote === "boolean" ? repo.hasNote : null,
  };
}

/** Two records of one project. Every field is merged on its own, so the order does not matter. */
function mergeProjects(a: Project, b: Project): Project {
  const either = (x: boolean | null, y: boolean | null) => (x === null ? y : y === null ? x : x || y);
  return {
    key: a.key,
    fullName: a.fullName < b.fullName ? a.fullName : b.fullName,
    savedDays: maxOf(a.savedDays, b.savedDays),
    archived: a.archived || b.archived,
    pushedDays: minOf(a.pushedDays, b.pushedDays),
    licensed: either(a.licensed, b.licensed),
    majorDays: minOf(a.majorDays, b.majorDays),
    vitality: maxOf(a.vitality, b.vitality),
    using: a.using || b.using,
    trying: a.trying || b.trying,
    skipped: a.skipped && b.skipped,
    hasNote: either(a.hasNote, b.hasNote),
  };
}

interface QueueItem {
  key: string;
  fullName: string;
  status: "queued" | "reading" | "done";
  addedDays: number | null;
  updatedDays: number | null;
  updatedMs: number;
}

const QUEUE_RANK = { done: 0, queued: 1, reading: 2 };

function readQueue(
  entries: DailyBriefSnapshot["queue"],
  clock: Clock,
): { items: Map<string, QueueItem>; skipped: number } {
  const items = new Map<string, QueueItem>();
  let skipped = 0;
  for (const entry of Array.isArray(entries) ? (entries as DailyBriefQueueInput[]) : []) {
    const fullName = nameOf(entry);
    if (fullName === null || !Object.hasOwn(QUEUE_RANK, entry.status)) {
      skipped += 1;
      continue;
    }
    const key = fullName.toLowerCase();
    const updatedDays = daysSince(entry.updatedAt, clock);
    const item: QueueItem = {
      key,
      fullName,
      status: entry.status,
      addedDays: daysSince(entry.addedAt, clock),
      updatedDays,
      updatedMs: updatedDays === null ? 0 : parseCurationHabitTimestamp(entry.updatedAt)!,
    };
    const known = items.get(key);
    if (!known) {
      items.set(key, item);
      continue;
    }
    // The last change decides where the project stands.
    const newer = item.updatedMs - known.updatedMs || QUEUE_RANK[item.status] - QUEUE_RANK[known.status];
    items.set(key, {
      ...(newer > 0 ? item : known),
      fullName: item.fullName < known.fullName ? item.fullName : known.fullName,
      addedDays: maxOf(item.addedDays, known.addedDays),
    });
  }
  return { items, skipped };
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

/** FNV-1a over the day and the name: a fixed shuffle that changes every day. */
function dailyOrder(day: number, key: string): number {
  let hash = 0x811c9dc5 ^ day;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  // The last characters alone would barely reach the high bits.
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}

interface Candidate {
  key: string;
  priority: number;
  /** Smaller goes first among candidates of the same priority. */
  order: number;
  action: DailyBriefAction;
}

const compareCandidates = (a: Candidate, b: Candidate): number =>
  b.priority - a.priority || a.order - b.order || compareText(a.key, b.key);

/** Builds the brief of one local day. */
export function buildDailyBrief(
  snapshot: DailyBriefSnapshot | null | undefined,
  options: DailyBriefOptions = {},
): DailyBrief {
  const nowMs = momentOf(options.referenceDate) ?? Date.now();
  const clock = clockAt(nowMs, options.utcOffsetMinutes);
  const recorded = clockAt(momentOf(options.recordedAt) ?? nowMs, options.utcOffsetMinutes);

  const projects = new Map<string, Project>();
  const { items: queue, skipped: skippedEntries } = readQueue(snapshot?.queue, clock);
  let skipped = skippedEntries;
  for (const repo of Array.isArray(snapshot?.repos) ? (snapshot.repos as DailyBriefRepoInput[]) : []) {
    const fullName = nameOf(repo);
    if (fullName === null) {
      skipped += 1;
      continue;
    }
    const project = readProject(repo, fullName, clock, recorded);
    const known = projects.get(project.key);
    projects.set(project.key, known ? mergeProjects(known, project) : project);
  }

  const byKind = new Map<DailyBriefActionKind, Candidate[]>();
  const suggest = (
    kind: DailyBriefActionKind,
    { key, fullName }: { key: string; fullName: string },
    priority: number,
    order: number,
    code: DailyBriefReasonCode,
    value: number | null,
    relation: DailyBriefRelation,
    count = 1,
  ) => {
    const minutes = kind === "review" ? Math.min(count, REVIEWS_PER_DAY) * MINUTES_PER_REVIEW : MINUTES[kind];
    const candidate: Candidate = {
      key,
      priority,
      order,
      action: { id: `${kind}:${key}`, kind, repo: fullName, count, reason: { code, value }, relation, minutes },
    };
    const list = byKind.get(kind);
    if (list) list.push(candidate);
    else byKind.set(kind, [candidate]);
  };

  const relationOf = (key: string): DailyBriefRelation => {
    const project = projects.get(key);
    if (project?.using) return "using";
    if (project?.trying) return "trying";
    return (queue.get(key)?.status ?? "done") === "done" ? "saved" : "reading";
  };

  const alerts = new Map<DailyBriefAlertKind, DailyBriefAlert>();
  for (const project of projects.values()) {
    if (project.skipped) continue;
    const { key, pushedDays, majorDays, vitality, savedDays } = project;
    const relation = relationOf(key);
    const tier = relation === "using" ? 2 : relation === "saved" ? 0 : 1;
    const shuffled = dailyOrder(clock.today, key);
    const warn = (
      kind: DailyBriefAlertKind,
      code: DailyBriefReasonCode,
      value: number | null,
      order = shuffled,
    ) => {
      const alert = alerts.get(kind) ?? { kind, count: 0, inUse: 0 };
      alert.count += 1;
      if (project.using) alert.inUse += 1;
      alerts.set(kind, alert);
      suggest(kind, project, PRIORITY[kind][tier], order, code, value, relation);
    };

    if (majorDays !== null && majorDays <= DAILY_BRIEF_RELEASE_DAYS) warn("release", "released", majorDays, majorDays);
    // Archiving explains everything that follows from it.
    if (project.archived) {
      warn("archived", "archived", null);
      continue;
    }
    if (project.licensed === false) warn("license", "no_license", null);
    if (pushedDays !== null && pushedDays >= DAILY_BRIEF_STALE_DAYS) warn("maintenance", "no_push", pushedDays);
    else if (vitality !== null && vitality < DAILY_BRIEF_WEAK_VITALITY) warn("maintenance", "weak_vitality", vitality);
    if (project.hasNote === false && savedDays !== null && savedDays <= DAILY_BRIEF_NOTE_DAYS) {
      suggest("note", project, PRIORITY_NOTE, savedDays, "no_note", savedDays, relation);
    }
  }

  const plan = buildSpacedReviewPlan(Array.isArray(snapshot?.reviews) ? snapshot.reviews : [], {
    referenceDate: new Date(nowMs),
    utcOffsetMinutes: clock.offsetMs / 60_000,
  });
  skipped += plan.skipped;
  const due = [...plan.overdue, ...plan.dueToday];
  // One action for all of them. Each one could be the first, in case the first is spoken for.
  due.slice(0, DAILY_BRIEF_ACTION_LIMIT).forEach(({ fullName }, index) => {
    const key = fullName.toLowerCase();
    const isOverdue = plan.overdue.length > 0;
    suggest(
      "review",
      { key, fullName },
      isOverdue ? PRIORITY_REVIEW_OVERDUE : PRIORITY_REVIEW_TODAY,
      index,
      isOverdue ? "review_overdue" : "review_today",
      isOverdue ? -plan.overdue[0]!.daysUntilDue : null,
      relationOf(key),
      due.length,
    );
  });

  const counts = { waiting: 0, reading: 0 };
  for (const item of queue.values()) {
    if (item.status === "done") continue;
    const isReading = item.status === "reading";
    counts[isReading ? "reading" : "waiting"] += 1;
    const days = (isReading ? item.updatedDays : null) ?? item.addedDays;
    // The longest wait first; without a date nobody knows how long it was.
    const order = days === null ? 1 : -days;
    suggest(
      "read",
      item,
      isReading ? PRIORITY_READING : PRIORITY_WAITING,
      order,
      isReading ? "in_progress" : "waiting",
      days,
      relationOf(item.key),
    );
  }

  for (const list of byKind.values()) list.sort(compareCandidates);
  const actions: DailyBriefAction[] = [];
  const taken = new Set<string>();
  while (actions.length < DAILY_BRIEF_ACTION_LIMIT) {
    let best: Candidate | null = null;
    for (const kind of DAILY_BRIEF_ACTION_KINDS) {
      const next = byKind.get(kind)?.find(({ key }) => !taken.has(key));
      if (next && (best === null || next.priority > best.priority)) best = next;
    }
    if (!best) break;
    actions.push(best.action);
    taken.add(best.key);
    byKind.delete(best.action.kind);
  }

  // A rediscovery is a project nothing else asks for.
  const busy = new Set([...taken, ...due.map(({ fullName }) => fullName.toLowerCase())]);
  let revisit: Project | null = null;
  let revisitOrder = Infinity;
  for (const project of projects.values()) {
    const { key, savedDays, archived, skipped: putAside } = project;
    if (archived || putAside || busy.has(key) || (queue.get(key)?.status ?? "done") !== "done") continue;
    if (savedDays !== null && savedDays < DAILY_BRIEF_REVISIT_DAYS) continue;
    // Projects without a date only fill in while there is no other.
    const order = dailyOrder(clock.today, key) + (savedDays === null ? 2 ** 32 : 0);
    if (order < revisitOrder || (order === revisitOrder && key < revisit!.key)) {
      revisit = project;
      revisitOrder = order;
    }
  }

  const isEmpty = projects.size === 0 && queue.size === 0 && plan.total === 0;
  return {
    status: isEmpty ? "empty" : actions.length === 0 ? "clear" : "plan",
    date: new Date(clock.today * DAY_MS).toISOString().slice(0, 10),
    projectCount: projects.size,
    actions,
    estimatedMinutes: actions.reduce((sum, { minutes }) => sum + minutes, 0),
    reviews: { overdue: plan.overdue.length, dueToday: plan.dueToday.length },
    queue: counts,
    alerts: DAILY_BRIEF_ALERT_KINDS.flatMap((kind) => alerts.get(kind) ?? []),
    revisit: revisit && { repo: revisit.fullName, savedDaysAgo: revisit.savedDays },
    skipped,
  };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** What the card and the summary have in common. None of it names a project. */
export interface DailyBriefLabels {
  title: string;
  /** What to do. */
  action: (action: Pick<DailyBriefAction, "kind" | "count" | "reason">) => string;
  /** Why today. */
  reason: (action: Pick<DailyBriefAction, "kind" | "count" | "reason" | "relation">) => string;
  alert: (alert: DailyBriefAlert) => string;
  minutes: (n: number) => string;
  /** The plan in one sentence. */
  plan: (actions: number, minutes: number) => string;
  reviews: (overdue: number, dueToday: number) => string;
  queue: (waiting: number, reading: number) => string;
  saved: (days: number | null) => string;
  clear: string;
  empty: string;
}

interface BriefCopy {
  title: string;
  actions: Record<Exclude<DailyBriefActionKind, "review" | "read">, string> & {
    review: (n: number) => string;
    read: Record<"in_progress" | "waiting", string>;
  };
  reasons: Record<
    Exclude<DailyBriefReasonCode, "archived" | "no_license" | "no_note" | "review_today">,
    (value: number) => string
  > &
    Record<"archived" | "no_license" | "review_today" | "no_note" | "in_progress_undated" | "waiting_undated", string>;
  relations: Record<Exclude<DailyBriefRelation, "saved">, string>;
  alerts: Record<DailyBriefAlertKind, (n: number) => string>;
  inUse: (n: number) => string;
  minutes: (n: number) => string;
  plan: (actions: number, minutes: number) => string;
  overdue: (n: number) => string;
  dueToday: (n: number) => string;
  noReviews: string;
  waiting: (n: number) => string;
  reading: (n: number) => string;
  noQueue: string;
  saved: (days: number) => string;
  savedUndated: string;
  clear: string;
  empty: string;
  /** Between two facts. */
  comma: string;
  /** Between a label and its text. */
  colon: string;
  markdown: {
    date: string;
    plan: string;
    reviews: string;
    queue: string;
    actions: string;
    alerts: string;
    revisit: string;
    revisitLine: (saved: string) => string;
    privacy: string;
  };
}

const COPY: Record<SupportedLocale, BriefCopy> = {
  "zh-TW": {
    title: "今日策展簡報",
    actions: {
      archived: "決定要不要換掉這個已封存的專案",
      release: "更新前先看重大變更",
      review: (n) => `複習 ${n} 個專案`,
      read: { in_progress: "接著讀完", waiting: "開始讀研讀清單裡的專案" },
      license: "確認授權條款",
      maintenance: "確認專案是否還有人維護",
      note: "寫下收錄的理由",
    },
    reasons: {
      archived: "作者已封存，不會再更新",
      released: (n) => (n === 0 ? "今天發布了重大版本" : `${n} 天前發布了重大版本`),
      review_overdue: (n) => `最早的一個逾期 ${n} 天`,
      review_today: "今天到期",
      in_progress: (n) => (n === 0 ? "今天讀過" : `${n} 天沒有進展`),
      in_progress_undated: "閱讀中",
      waiting: (n) => (n === 0 ? "今天加入" : `已等待 ${n} 天`),
      waiting_undated: "等待閱讀",
      no_license: "GitHub 沒有辨識到授權條款",
      no_push: (n) => `${n} 天沒有推送`,
      weak_vitality: (n) => `生命力 ${n} / 100`,
      no_note: "剛收錄，還沒有筆記",
    },
    relations: { using: "使用中", trying: "想試用", reading: "在研讀清單中" },
    alerts: {
      archived: (n) => `${n} 個已封存`,
      release: (n) => `${n} 個重大版本`,
      maintenance: (n) => `${n} 個久未維護`,
      license: (n) => `${n} 個沒有授權資訊`,
    },
    inUse: (n) => `${n} 個使用中`,
    minutes: (n) => `${n} 分鐘`,
    plan: (a, m) => `${a} 件事，約 ${m} 分鐘`,
    overdue: (n) => `${n} 個逾期`,
    dueToday: (n) => `${n} 個今天到期`,
    noReviews: "沒有到期的複習",
    waiting: (n) => `${n} 個待讀`,
    reading: (n) => `${n} 個閱讀中`,
    noQueue: "沒有待讀專案",
    saved: (n) => `${n} 天前收錄`,
    savedUndated: "收錄日期不明",
    clear: "今天沒有需要處理的事。",
    empty: "還沒有收錄任何專案。",
    comma: "，",
    colon: "：",
    markdown: {
      date: "日期",
      plan: "計畫",
      reviews: "複習",
      queue: "研讀清單",
      actions: "今天要做的事",
      alerts: "提醒",
      revisit: "重新認識",
      revisitLine: (saved) => `回頭看一個舊收藏（${saved}）`,
      privacy: "這份摘要不含專案名稱、筆記內容與帳號名稱。",
    },
  },
  "zh-CN": {
    title: "今日策展简报",
    actions: {
      archived: "决定要不要换掉这个已归档的项目",
      release: "更新前先看重大变更",
      review: (n) => `复习 ${n} 个项目`,
      read: { in_progress: "接着读完", waiting: "开始读研读清单里的项目" },
      license: "确认许可证",
      maintenance: "确认项目是否还有人维护",
      note: "写下收录的理由",
    },
    reasons: {
      archived: "作者已归档，不会再更新",
      released: (n) => (n === 0 ? "今天发布了重大版本" : `${n} 天前发布了重大版本`),
      review_overdue: (n) => `最早的一个逾期 ${n} 天`,
      review_today: "今天到期",
      in_progress: (n) => (n === 0 ? "今天读过" : `${n} 天没有进展`),
      in_progress_undated: "阅读中",
      waiting: (n) => (n === 0 ? "今天加入" : `已等待 ${n} 天`),
      waiting_undated: "等待阅读",
      no_license: "GitHub 没有识别到许可证",
      no_push: (n) => `${n} 天没有推送`,
      weak_vitality: (n) => `生命力 ${n} / 100`,
      no_note: "刚收录，还没有笔记",
    },
    relations: { using: "使用中", trying: "想试用", reading: "在研读清单中" },
    alerts: {
      archived: (n) => `${n} 个已归档`,
      release: (n) => `${n} 个重大版本`,
      maintenance: (n) => `${n} 个久未维护`,
      license: (n) => `${n} 个没有许可证信息`,
    },
    inUse: (n) => `${n} 个使用中`,
    minutes: (n) => `${n} 分钟`,
    plan: (a, m) => `${a} 件事，约 ${m} 分钟`,
    overdue: (n) => `${n} 个逾期`,
    dueToday: (n) => `${n} 个今天到期`,
    noReviews: "没有到期的复习",
    waiting: (n) => `${n} 个待读`,
    reading: (n) => `${n} 个阅读中`,
    noQueue: "没有待读项目",
    saved: (n) => `${n} 天前收录`,
    savedUndated: "收录日期不明",
    clear: "今天没有需要处理的事。",
    empty: "还没有收录任何项目。",
    comma: "，",
    colon: "：",
    markdown: {
      date: "日期",
      plan: "计划",
      reviews: "复习",
      queue: "研读清单",
      actions: "今天要做的事",
      alerts: "提醒",
      revisit: "重新认识",
      revisitLine: (saved) => `回头看一个旧收藏（${saved}）`,
      privacy: "这份摘要不含项目名称、笔记内容与账号名称。",
    },
  },
  en: {
    title: "Daily curator brief",
    actions: {
      archived: "Decide whether to replace this archived project",
      release: "Read the breaking changes before you update",
      review: (n) => `Review ${n} ${n === 1 ? "project" : "projects"}`,
      read: { in_progress: "Finish what you are reading", waiting: "Start a project from the reading queue" },
      license: "Check the license",
      maintenance: "Check whether it is still maintained",
      note: "Write down why you saved it",
    },
    reasons: {
      archived: "Archived by its owner, no more updates",
      released: (n) => (n === 0 ? "Major release today" : `Major release ${n} ${n === 1 ? "day" : "days"} ago`),
      review_overdue: (n) => `The oldest is ${n} ${n === 1 ? "day" : "days"} overdue`,
      review_today: "Due today",
      in_progress: (n) => (n === 0 ? "Touched today" : `No progress for ${n} ${n === 1 ? "day" : "days"}`),
      in_progress_undated: "In progress",
      waiting: (n) => (n === 0 ? "Added today" : `Waiting for ${n} ${n === 1 ? "day" : "days"}`),
      waiting_undated: "Waiting to be read",
      no_license: "GitHub recognizes no license",
      no_push: (n) => `No push for ${n} days`,
      weak_vitality: (n) => `Vitality ${n} / 100`,
      no_note: "Saved recently, no note yet",
    },
    relations: { using: "in use", trying: "want to try", reading: "in the reading queue" },
    alerts: {
      archived: (n) => `${n} archived`,
      release: (n) => `${n} major ${n === 1 ? "release" : "releases"}`,
      maintenance: (n) => `${n} unmaintained`,
      license: (n) => `${n} without a license`,
    },
    inUse: (n) => `${n} in use`,
    minutes: (n) => `${n} min`,
    plan: (a, m) => `${a} ${a === 1 ? "action" : "actions"}, about ${m} min`,
    overdue: (n) => `${n} overdue`,
    dueToday: (n) => `${n} due today`,
    noReviews: "No reviews due",
    waiting: (n) => `${n} to read`,
    reading: (n) => `${n} in progress`,
    noQueue: "Nothing to read",
    saved: (n) => `saved ${n} days ago`,
    savedUndated: "saved at an unknown date",
    clear: "Nothing needs your attention today.",
    empty: "No projects saved yet.",
    comma: ", ",
    colon: ": ",
    markdown: {
      date: "Date",
      plan: "Plan",
      reviews: "Reviews",
      queue: "Reading queue",
      actions: "Today",
      alerts: "Alerts",
      revisit: "Rediscover",
      revisitLine: (saved) => `Look at an older project again (${saved})`,
      privacy: "This summary contains no project names, notes or account names.",
    },
  },
  ja: {
    title: "今日のキュレーションブリーフ",
    actions: {
      archived: "アーカイブ済みのプロジェクトを置き換えるか決める",
      release: "更新前に破壊的変更を確認する",
      review: (n) => `${n} 件を復習する`,
      read: { in_progress: "読みかけを読み終える", waiting: "読書キューの 1 件を読み始める" },
      license: "ライセンスを確認する",
      maintenance: "保守が続いているか確認する",
      note: "保存した理由を書き残す",
    },
    reasons: {
      archived: "作者がアーカイブ済み、今後の更新なし",
      released: (n) => (n === 0 ? "今日メジャーリリース" : `${n} 日前にメジャーリリース`),
      review_overdue: (n) => `最も古いものは ${n} 日超過`,
      review_today: "今日が期限",
      in_progress: (n) => (n === 0 ? "今日更新" : `${n} 日間進展なし`),
      in_progress_undated: "読書中",
      waiting: (n) => (n === 0 ? "今日追加" : `${n} 日待機中`),
      waiting_undated: "未読",
      no_license: "GitHub がライセンスを認識していません",
      no_push: (n) => `${n} 日間プッシュなし`,
      weak_vitality: (n) => `生命力 ${n} / 100`,
      no_note: "保存したばかりで、メモがまだありません",
    },
    relations: { using: "使用中", trying: "試したい", reading: "読書キューにあり" },
    alerts: {
      archived: (n) => `アーカイブ済み ${n} 件`,
      release: (n) => `メジャーリリース ${n} 件`,
      maintenance: (n) => `保守停滞 ${n} 件`,
      license: (n) => `ライセンス不明 ${n} 件`,
    },
    inUse: (n) => `使用中 ${n} 件`,
    minutes: (n) => `${n} 分`,
    plan: (a, m) => `${a} 件、約 ${m} 分`,
    overdue: (n) => `期限切れ ${n} 件`,
    dueToday: (n) => `今日が期限 ${n} 件`,
    noReviews: "期限の来た復習なし",
    waiting: (n) => `未読 ${n} 件`,
    reading: (n) => `読書中 ${n} 件`,
    noQueue: "読むものなし",
    saved: (n) => `${n} 日前に保存`,
    savedUndated: "保存日不明",
    clear: "今日対応が必要なものはありません。",
    empty: "保存したプロジェクトはまだありません。",
    comma: "、",
    colon: "：",
    markdown: {
      date: "日付",
      plan: "計画",
      reviews: "復習",
      queue: "読書キュー",
      actions: "今日やること",
      alerts: "お知らせ",
      revisit: "再発見",
      revisitLine: (saved) => `以前のプロジェクトをもう一度見る（${saved}）`,
      privacy: "この要約にプロジェクト名、メモの内容、アカウント名は含まれません。",
    },
  },
  ko: {
    title: "오늘의 큐레이션 브리핑",
    actions: {
      archived: "보관된 프로젝트를 교체할지 결정하기",
      release: "업데이트 전에 호환성 변경 확인하기",
      review: (n) => `프로젝트 ${n}개 복습하기`,
      read: { in_progress: "읽던 프로젝트 마저 읽기", waiting: "독서 큐에서 하나 읽기 시작하기" },
      license: "라이선스 확인하기",
      maintenance: "아직 유지보수되는지 확인하기",
      note: "저장한 이유 적어 두기",
    },
    reasons: {
      archived: "소유자가 보관 처리해 더 이상 업데이트되지 않음",
      released: (n) => (n === 0 ? "오늘 메이저 릴리스" : `${n}일 전 메이저 릴리스`),
      review_overdue: (n) => `가장 오래된 항목이 ${n}일 지남`,
      review_today: "오늘 복습",
      in_progress: (n) => (n === 0 ? "오늘 읽음" : `${n}일 동안 진척 없음`),
      in_progress_undated: "읽는 중",
      waiting: (n) => (n === 0 ? "오늘 추가" : `${n}일째 대기 중`),
      waiting_undated: "읽기 대기 중",
      no_license: "GitHub에서 라이선스를 인식하지 못함",
      no_push: (n) => `${n}일 동안 푸시 없음`,
      weak_vitality: (n) => `생명력 ${n} / 100`,
      no_note: "최근 저장했지만 아직 메모 없음",
    },
    relations: { using: "사용 중", trying: "써보고 싶음", reading: "독서 큐에 있음" },
    alerts: {
      archived: (n) => `보관됨 ${n}개`,
      release: (n) => `메이저 릴리스 ${n}개`,
      maintenance: (n) => `유지보수 중단 ${n}개`,
      license: (n) => `라이선스 정보 없음 ${n}개`,
    },
    inUse: (n) => `사용 중 ${n}개`,
    minutes: (n) => `${n}분`,
    plan: (a, m) => `할 일 ${a}개, 약 ${m}분`,
    overdue: (n) => `기한 지남 ${n}개`,
    dueToday: (n) => `오늘 복습 ${n}개`,
    noReviews: "복습할 항목 없음",
    waiting: (n) => `읽기 대기 ${n}개`,
    reading: (n) => `읽는 중 ${n}개`,
    noQueue: "읽을 항목 없음",
    saved: (n) => `${n}일 전 저장`,
    savedUndated: "저장 날짜 알 수 없음",
    clear: "오늘은 처리할 일이 없습니다.",
    empty: "아직 저장한 프로젝트가 없습니다.",
    comma: ", ",
    colon: ": ",
    markdown: {
      date: "날짜",
      plan: "계획",
      reviews: "복습",
      queue: "독서 큐",
      actions: "오늘 할 일",
      alerts: "알림",
      revisit: "다시 보기",
      revisitLine: (saved) => `예전에 저장한 프로젝트 다시 보기 (${saved})`,
      privacy: "이 요약에는 프로젝트 이름, 메모 내용, 계정 이름이 없습니다.",
    },
  },
};

function reasonText(copy: BriefCopy, { code, value }: DailyBriefAction["reason"]): string {
  const { reasons } = copy;
  switch (code) {
    case "archived":
    case "no_license":
    case "no_note":
    case "review_today":
      return reasons[code];
    case "in_progress":
    case "waiting":
      return value === null ? reasons[`${code}_undated`] : reasons[code](value);
    default:
      return reasons[code](value ?? 0);
  }
}

/** The words of one locale; English for anything unknown. */
export function dailyBriefLabels(locale?: string | null): DailyBriefLabels {
  const copy = COPY[normalizeLocale(locale, "en")];
  const join = (facts: readonly (string | false)[]) => facts.filter(Boolean).join(copy.comma);
  return {
    title: copy.title,
    action: ({ kind, count, reason }) => {
      if (kind === "review") return copy.actions.review(count);
      if (kind === "read") return copy.actions.read[reason.code === "in_progress" ? "in_progress" : "waiting"];
      return copy.actions[kind];
    },
    reason: ({ kind, reason, relation }) =>
      join([
        reasonText(copy, reason),
        // A group of reviews has no single relation, and the queue would only repeat itself.
        kind !== "review" && relation !== "saved" && !(kind === "read" && relation === "reading")
          ? copy.relations[relation]
          : false,
      ]),
    alert: ({ kind, count, inUse }) => join([copy.alerts[kind](count), inUse > 0 && copy.inUse(inUse)]),
    minutes: copy.minutes,
    plan: copy.plan,
    reviews: (overdue, dueToday) =>
      join([overdue > 0 && copy.overdue(overdue), dueToday > 0 && copy.dueToday(dueToday)]) || copy.noReviews,
    queue: (waiting, reading) =>
      join([reading > 0 && copy.reading(reading), waiting > 0 && copy.waiting(waiting)]) || copy.noQueue,
    saved: (days) => (days === null ? copy.savedUndated : copy.saved(days)),
    clear: copy.clear,
    empty: copy.empty,
  };
}

/** `2026-12-25` as a heading with the weekday, or the text itself when it is no date. */
export function formatDailyBriefDate(date: string, locale?: string | null): string {
  const ms = /^\d{4}-\d\d-\d\d$/.test(date) ? Date.parse(date) : Number.NaN;
  if (Number.isNaN(ms)) return date;
  return new Intl.DateTimeFormat(normalizeLocale(locale, "en"), {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
    timeZone: "UTC",
  }).format(ms);
}

/**
 * The brief as Markdown that is safe to share: counts, days and the engine's own wording. No
 * project name, note or account can be in it.
 */
export function formatDailyBriefMarkdown(brief: DailyBrief, locale?: string | null): string {
  const { markdown: copy, colon } = COPY[normalizeLocale(locale, "en")];
  const labels = dailyBriefLabels(locale);
  const lines = [`# ${labels.title}`, "", `- ${copy.date}${colon}${brief.date}`];
  if (brief.status === "empty") {
    lines.push("", labels.empty);
  } else {
    const { actions, reviews, queue, alerts, revisit } = brief;
    if (actions.length > 0) lines.push(`- ${copy.plan}${colon}${labels.plan(actions.length, brief.estimatedMinutes)}`);
    lines.push(
      `- ${copy.reviews}${colon}${labels.reviews(reviews.overdue, reviews.dueToday)}`,
      `- ${copy.queue}${colon}${labels.queue(queue.waiting, queue.reading)}`,
      "",
      `## ${copy.actions}`,
      "",
    );
    if (actions.length === 0) lines.push(labels.clear);
    for (const action of actions) {
      lines.push(`- [ ] ${labels.action(action)}${colon}${labels.reason(action)} (${labels.minutes(action.minutes)})`);
    }
    if (alerts.length > 0) {
      lines.push("", `## ${copy.alerts}`, "", ...alerts.map((alert) => `- ${labels.alert(alert)}`));
    }
    if (revisit) {
      lines.push("", `## ${copy.revisit}`, "", `- ${copy.revisitLine(labels.saved(revisit.savedDaysAgo))}`);
    }
  }
  lines.push("", `_${copy.privacy}_`, "");
  return lines.join("\n");
}
