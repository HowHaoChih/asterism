/**
 * Focus timer: runs a reading plan as focus blocks with breaks in between.
 *
 * Rules that hold for every call:
 * - Pure and deterministic. There is no clock in here: the caller reports elapsed
 *   milliseconds with `advanceFocusTimer`, so a late or missing tick loses no time.
 * - A phase never runs over. Time past its end is dropped and the next phase waits for the
 *   reader, so a laptop that slept for an hour does not count as an hour of reading.
 * - Bad input (NaN, Infinity, negative time, a clock set back) never moves the timer.
 * - A call that changes nothing returns the state it was given.
 */
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export type FocusTimerPhaseKind = "focus" | "short_break" | "long_break";

/** `ready` waits for the reader to start the current phase. */
export type FocusTimerStatus = "ready" | "running" | "paused" | "finished";

export interface FocusTimerPhase {
  kind: FocusTimerPhaseKind;
  durationMs: number;
}

/** A phase that is over. */
export interface FocusTimerRecord extends FocusTimerPhase {
  /** Time that really passed, never more than `durationMs`. */
  spentMs: number;
  /** `stopped`: the reader finished the session during this phase. */
  outcome: "completed" | "skipped" | "stopped";
}

export interface FocusTimerState {
  phases: readonly FocusTimerPhase[];
  /** The phases that are over, in order. The current phase is `phases[history.length]`. */
  history: readonly FocusTimerRecord[];
  status: FocusTimerStatus;
  /** Time spent in the current phase. */
  elapsedMs: number;
}

export interface FocusTimerSummary {
  focusMs: number;
  plannedFocusMs: number;
  breakMs: number;
  /** Focus blocks that ran to the end. */
  completedBlocks: number;
  plannedBlocks: number;
  /** Reading time compared with the plan, 0..100. */
  focusPercent: number;
}

/* ------------------------------------------------------------------ *
 * Cadence
 * ------------------------------------------------------------------ */

const MINUTE_MS = 60_000;

/** The length a focus block aims for. */
export const FOCUS_TIMER_BLOCK_MINUTES = 25;
export const FOCUS_TIMER_SHORT_BREAK_MINUTES = 5;
export const FOCUS_TIMER_LONG_BREAK_MINUTES = 15;
/** A long break follows every fourth block. */
export const FOCUS_TIMER_BLOCKS_PER_LONG_BREAK = 4;
/** The longest plan the timer accepts, the same as the session planner. */
export const FOCUS_TIMER_MAX_MINUTES = 480;

/**
 * Splits planned reading minutes into even focus blocks of about 25 minutes, with a break
 * between two blocks. The blocks add up to exactly the planned minutes; breaks come on top.
 * Returns no phases when there is nothing to read.
 */
export function suggestFocusTimerPhases(plannedMinutes: number): FocusTimerPhase[] {
  if (!Number.isFinite(plannedMinutes)) return [];
  const total = Math.min(FOCUS_TIMER_MAX_MINUTES, Math.round(plannedMinutes));
  if (total <= 0) return [];
  const blocks = Math.max(1, Math.round(total / FOCUS_TIMER_BLOCK_MINUTES));
  const base = Math.floor(total / blocks);
  const longer = total % blocks;
  const phases: FocusTimerPhase[] = [];
  for (let block = 0; block < blocks; block += 1) {
    if (block > 0) {
      const long = block % FOCUS_TIMER_BLOCKS_PER_LONG_BREAK === 0;
      phases.push({
        kind: long ? "long_break" : "short_break",
        durationMs:
          (long ? FOCUS_TIMER_LONG_BREAK_MINUTES : FOCUS_TIMER_SHORT_BREAK_MINUTES) * MINUTE_MS,
      });
    }
    phases.push({ kind: "focus", durationMs: (base + (block < longer ? 1 : 0)) * MINUTE_MS });
  }
  return phases;
}

/* ------------------------------------------------------------------ *
 * State machine
 * ------------------------------------------------------------------ */

/** A timer that waits at its first phase. Phases without a usable length are left out. */
export function createFocusTimer(phases: readonly FocusTimerPhase[]): FocusTimerState {
  const usable = phases.filter(
    ({ durationMs }) => Number.isFinite(durationMs) && durationMs > 0,
  );
  return {
    phases: usable,
    history: [],
    status: usable.length > 0 ? "ready" : "finished",
    elapsedMs: 0,
  };
}

/** The phase the timer is in, or null once the session is over. */
export function currentFocusTimerPhase(state: FocusTimerState): FocusTimerPhase | null {
  return state.status === "finished" ? null : (state.phases[state.history.length] ?? null);
}

/** Closes the current phase. The next one waits for the reader. */
function closePhase(
  state: FocusTimerState,
  phase: FocusTimerPhase,
  spentMs: number,
  outcome: FocusTimerRecord["outcome"],
): FocusTimerState {
  const history = [...state.history, { ...phase, spentMs, outcome }];
  const over = outcome === "stopped" || history.length >= state.phases.length;
  return { ...state, history, status: over ? "finished" : "ready", elapsedMs: 0 };
}

/** Starts the phase that is waiting. */
export function startFocusTimer(state: FocusTimerState): FocusTimerState {
  return state.status === "ready" ? { ...state, status: "running" } : state;
}

export function pauseFocusTimer(state: FocusTimerState): FocusTimerState {
  return state.status === "running" ? { ...state, status: "paused" } : state;
}

export function resumeFocusTimer(state: FocusTimerState): FocusTimerState {
  return state.status === "paused" ? { ...state, status: "running" } : state;
}

/** Puts the current phase back to its full length. Phases that are over stay counted. */
export function resetFocusTimerPhase(state: FocusTimerState): FocusTimerState {
  if (state.status === "finished" || (state.status === "ready" && state.elapsedMs === 0)) {
    return state;
  }
  return { ...state, status: "ready", elapsedMs: 0 };
}

/** Ends the current phase early and moves to the next one. */
export function skipFocusTimerPhase(state: FocusTimerState): FocusTimerState {
  const phase = currentFocusTimerPhase(state);
  return phase ? closePhase(state, phase, state.elapsedMs, "skipped") : state;
}

/** Ends the whole session. Time already spent in the current phase still counts. */
export function finishFocusTimer(state: FocusTimerState): FocusTimerState {
  const phase = currentFocusTimerPhase(state);
  if (!phase) return state;
  if (state.elapsedMs === 0) return { ...state, status: "finished" };
  return closePhase(state, phase, state.elapsedMs, "stopped");
}

/** Lets time pass. Only a running timer moves, and only up to the end of its phase. */
export function advanceFocusTimer(state: FocusTimerState, deltaMs: number): FocusTimerState {
  const phase = currentFocusTimerPhase(state);
  if (!phase || state.status !== "running" || !(deltaMs > 0) || !Number.isFinite(deltaMs)) {
    return state;
  }
  const elapsedMs = state.elapsedMs + deltaMs;
  return elapsedMs >= phase.durationMs
    ? closePhase(state, phase, phase.durationMs, "completed")
    : { ...state, elapsedMs };
}

/* ------------------------------------------------------------------ *
 * Readings
 * ------------------------------------------------------------------ */

/** Time left in the current phase, never negative. */
export function focusTimerRemainingMs(state: FocusTimerState): number {
  const phase = currentFocusTimerPhase(state);
  return phase ? Math.max(0, phase.durationMs - state.elapsedMs) : 0;
}

/** Progress of the current phase, 0..1. A finished session is 1. */
export function focusTimerProgress(state: FocusTimerState): number {
  const phase = currentFocusTimerPhase(state);
  return phase ? Math.min(1, Math.max(0, state.elapsedMs / phase.durationMs)) : 1;
}

/** Reading time so far, breaks left out. */
export function focusTimerFocusMs(state: FocusTimerState): number {
  const current = currentFocusTimerPhase(state)?.kind === "focus" ? state.elapsedMs : 0;
  return state.history.reduce(
    (sum, record) => (record.kind === "focus" ? sum + record.spentMs : sum),
    current,
  );
}

/**
 * The remaining minutes, rounded up to a step that changes rarely: every five minutes and once
 * more for the last one. Screen readers hear this value instead of the running seconds.
 */
export function focusTimerCheckpointMinutes(state: FocusTimerState): number {
  const phase = currentFocusTimerPhase(state);
  if (!phase) return 0;
  const minutes = Math.ceil(focusTimerRemainingMs(state) / MINUTE_MS);
  if (minutes <= 1) return minutes;
  return Math.min(Math.ceil(minutes / 5) * 5, Math.ceil(phase.durationMs / MINUTE_MS));
}

/** "24:59", "0:07" or "75:00". A started second counts as a whole one. */
export function formatFocusTimerClock(ms: number): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 1000)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function summarizeFocusTimer(state: FocusTimerState): FocusTimerSummary {
  const planned = state.phases.filter((phase) => phase.kind === "focus");
  const plannedFocusMs = planned.reduce((sum, phase) => sum + phase.durationMs, 0);
  const focusMs = focusTimerFocusMs(state);
  const current = currentFocusTimerPhase(state);
  return {
    focusMs,
    plannedFocusMs,
    breakMs: state.history.reduce(
      (sum, record) => (record.kind === "focus" ? sum : sum + record.spentMs),
      current && current.kind !== "focus" ? state.elapsedMs : 0,
    ),
    completedBlocks: state.history.filter(
      (record) => record.kind === "focus" && record.outcome === "completed",
    ).length,
    plannedBlocks: planned.length,
    focusPercent: plannedFocusMs > 0 ? Math.floor((focusMs / plannedFocusMs) * 100) : 0,
  };
}

/* ------------------------------------------------------------------ *
 * Copy
 * ------------------------------------------------------------------ */

export interface FocusTimerLabels {
  title: string;
  /** One line about a session that has not started. */
  plan: (blocks: number, focusMinutes: number, breakMinutes: number) => string;
  /** The name of a phase; `block` counts focus blocks from 1. */
  phase: Record<FocusTimerPhaseKind, (block: number, blocks: number) => string>;
  /** The buttons that depend on whether the reader reads or rests. */
  start: Record<"focus" | "break", string>;
  skip: Record<"focus" | "break", string>;
  pause: string;
  resume: string;
  reset: string;
  finish: string;
  restart: string;
  /** The project the plan has at this point of the reading time. */
  plannedNow: string;
  openRepo: (fullName: string) => string;
  progress: string;
  running: (phase: string, minutes: number) => string;
  paused: (phase: string, minutes: number) => string;
  ready: (phase: string, minutes: number) => string;
  completed: (phase: string) => string;
  skipped: (phase: string) => string;
  finished: string;
  summaryTitle: string;
  summaryFocus: string;
  summaryBreaks: string;
  summaryBlocks: string;
  summaryPlanShare: string;
  ofTotal: (done: number, total: number) => string;
}

const LABELS: Record<SupportedLocale, FocusTimerLabels> = {
  "zh-TW": {
    title: "專注計時器",
    plan: (blocks, focus, rest) =>
      `${blocks} 個專注時段 · 閱讀 ${focus} 分鐘` + (rest > 0 ? ` · 休息 ${rest} 分鐘` : ""),
    phase: {
      focus: (block, blocks) => `第 ${block} / ${blocks} 個專注時段`,
      short_break: () => "短休息",
      long_break: () => "長休息",
    },
    start: { focus: "開始專注", break: "開始休息" },
    skip: { focus: "跳過這段", break: "跳過休息" },
    pause: "暫停",
    resume: "繼續",
    reset: "重設這段",
    finish: "結束計時",
    restart: "重新計時",
    plannedNow: "目前排定",
    openRepo: (name) => `開啟 ${name}`,
    progress: "這段的進度",
    running: (phase, minutes) => `${phase}，剩餘不超過 ${minutes} 分鐘。`,
    paused: (phase, minutes) => `${phase}已暫停，剩餘不超過 ${minutes} 分鐘。`,
    ready: (phase, minutes) => `${phase}，${minutes} 分鐘，準備開始。`,
    completed: (phase) => `${phase}結束。`,
    skipped: (phase) => `已跳過${phase}。`,
    finished: "專注計時完成。",
    summaryTitle: "計時總結",
    summaryFocus: "閱讀",
    summaryBreaks: "休息",
    summaryBlocks: "完成時段",
    summaryPlanShare: "計畫達成",
    ofTotal: (done, total) => `${done} / ${total}`,
  },
  "zh-CN": {
    title: "专注计时器",
    plan: (blocks, focus, rest) =>
      `${blocks} 个专注时段 · 阅读 ${focus} 分钟` + (rest > 0 ? ` · 休息 ${rest} 分钟` : ""),
    phase: {
      focus: (block, blocks) => `第 ${block} / ${blocks} 个专注时段`,
      short_break: () => "短休息",
      long_break: () => "长休息",
    },
    start: { focus: "开始专注", break: "开始休息" },
    skip: { focus: "跳过这段", break: "跳过休息" },
    pause: "暂停",
    resume: "继续",
    reset: "重置这段",
    finish: "结束计时",
    restart: "重新计时",
    plannedNow: "当前安排",
    openRepo: (name) => `打开 ${name}`,
    progress: "这段的进度",
    running: (phase, minutes) => `${phase}，剩余不超过 ${minutes} 分钟。`,
    paused: (phase, minutes) => `${phase}已暂停，剩余不超过 ${minutes} 分钟。`,
    ready: (phase, minutes) => `${phase}，${minutes} 分钟，准备开始。`,
    completed: (phase) => `${phase}结束。`,
    skipped: (phase) => `已跳过${phase}。`,
    finished: "专注计时完成。",
    summaryTitle: "计时总结",
    summaryFocus: "阅读",
    summaryBreaks: "休息",
    summaryBlocks: "完成时段",
    summaryPlanShare: "计划达成",
    ofTotal: (done, total) => `${done} / ${total}`,
  },
  en: {
    title: "Focus timer",
    plan: (blocks, focus, rest) =>
      `${blocks} focus ${blocks === 1 ? "block" : "blocks"} · ${focus} min reading` +
      (rest > 0 ? ` · ${rest} min breaks` : ""),
    phase: {
      focus: (block, blocks) => `Focus block ${block} of ${blocks}`,
      short_break: () => "Short break",
      long_break: () => "Long break",
    },
    start: { focus: "Start focusing", break: "Start break" },
    skip: { focus: "Skip block", break: "Skip break" },
    pause: "Pause",
    resume: "Resume",
    reset: "Reset phase",
    finish: "Finish timer",
    restart: "New timer",
    plannedNow: "Planned now",
    openRepo: (name) => `Open ${name}`,
    progress: "Phase progress",
    running: (phase, minutes) => `${phase}: up to ${minutes} min left.`,
    paused: (phase, minutes) => `${phase} paused: up to ${minutes} min left.`,
    ready: (phase, minutes) => `${phase}, ${minutes} min, ready to start.`,
    completed: (phase) => `${phase} is over.`,
    skipped: (phase) => `${phase} skipped.`,
    finished: "Focus timer finished.",
    summaryTitle: "Timer summary",
    summaryFocus: "Reading",
    summaryBreaks: "Breaks",
    summaryBlocks: "Blocks completed",
    summaryPlanShare: "Of the plan",
    ofTotal: (done, total) => `${done} of ${total}`,
  },
  ja: {
    title: "集中タイマー",
    plan: (blocks, focus, rest) =>
      `集中ブロック ${blocks} 回 · 読書 ${focus} 分` + (rest > 0 ? ` · 休憩 ${rest} 分` : ""),
    phase: {
      focus: (block, blocks) => `集中ブロック（${block} / ${blocks}）`,
      short_break: () => "短い休憩",
      long_break: () => "長い休憩",
    },
    start: { focus: "集中を開始", break: "休憩を開始" },
    skip: { focus: "ブロックをスキップ", break: "休憩をスキップ" },
    pause: "一時停止",
    resume: "再開",
    reset: "この区間をリセット",
    finish: "タイマーを終了",
    restart: "新しいタイマー",
    plannedNow: "現在の予定",
    openRepo: (name) => `${name} を開く`,
    progress: "この区間の進捗",
    running: (phase, minutes) => `${phase}、残り ${minutes} 分以内です。`,
    paused: (phase, minutes) => `${phase}を一時停止中、残り ${minutes} 分以内です。`,
    ready: (phase, minutes) => `${phase}、${minutes} 分、開始できます。`,
    completed: (phase) => `${phase}が終わりました。`,
    skipped: (phase) => `${phase}をスキップしました。`,
    finished: "集中タイマーが終了しました。",
    summaryTitle: "タイマーのまとめ",
    summaryFocus: "読書",
    summaryBreaks: "休憩",
    summaryBlocks: "完了ブロック",
    summaryPlanShare: "計画の達成率",
    ofTotal: (done, total) => `${done} / ${total}`,
  },
  ko: {
    title: "집중 타이머",
    plan: (blocks, focus, rest) =>
      `집중 블록 ${blocks}개 · 읽기 ${focus}분` + (rest > 0 ? ` · 휴식 ${rest}분` : ""),
    phase: {
      focus: (block, blocks) => `집중 블록 ${block} / ${blocks}`,
      short_break: () => "짧은 휴식",
      long_break: () => "긴 휴식",
    },
    start: { focus: "집중 시작", break: "휴식 시작" },
    skip: { focus: "블록 건너뛰기", break: "휴식 건너뛰기" },
    pause: "일시정지",
    resume: "계속",
    reset: "이 구간 초기화",
    finish: "타이머 끝내기",
    restart: "새 타이머",
    plannedNow: "현재 예정",
    openRepo: (name) => `${name} 열기`,
    progress: "이 구간 진행률",
    running: (phase, minutes) => `${phase}, ${minutes}분 이내 남음.`,
    paused: (phase, minutes) => `${phase} 일시정지됨, ${minutes}분 이내 남음.`,
    ready: (phase, minutes) => `${phase}, ${minutes}분, 시작할 수 있습니다.`,
    completed: (phase) => `${phase} 종료.`,
    skipped: (phase) => `${phase} 건너뜀.`,
    finished: "집중 타이머가 끝났습니다.",
    summaryTitle: "타이머 요약",
    summaryFocus: "읽기",
    summaryBreaks: "휴식",
    summaryBlocks: "완료한 블록",
    summaryPlanShare: "계획 달성률",
    ofTotal: (done, total) => `${done} / ${total}`,
  },
};

/** The timer copy of a locale; an unknown one gets English. */
export function focusTimerLabels(locale?: string | null): FocusTimerLabels {
  return LABELS[normalizeLocale(locale, "en")];
}

/** The name of `phases[index]`, such as "Focus block 2 of 3". */
export function focusTimerPhaseLabel(
  phases: readonly FocusTimerPhase[],
  index: number,
  locale?: string | null,
): string {
  const phase = phases[index];
  if (!phase) return "";
  const isFocus = ({ kind }: FocusTimerPhase) => kind === "focus";
  return focusTimerLabels(locale).phase[phase.kind](
    phases.slice(0, index + 1).filter(isFocus).length,
    phases.filter(isFocus).length,
  );
}

/** What just happened and what comes next, for a live region or a notice. Changes rarely. */
export function focusTimerAnnouncement(state: FocusTimerState, locale?: string | null): string {
  const labels = focusTimerLabels(locale);
  if (state.status === "finished") return labels.finished;
  const index = state.history.length;
  const phase = focusTimerPhaseLabel(state.phases, index, locale);
  if (state.status !== "ready") {
    return labels[state.status](phase, focusTimerCheckpointMinutes(state));
  }
  const next = labels.ready(phase, focusTimerCheckpointMinutes(state));
  const last = state.history[index - 1];
  if (!last) return next;
  const before = focusTimerPhaseLabel(state.phases, index - 1, locale);
  const happened = last.outcome === "skipped" ? labels.skipped(before) : labels.completed(before);
  // Chinese and Japanese sentences follow each other without a space.
  return happened + (happened.endsWith("。") ? "" : " ") + next;
}
