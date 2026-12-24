/**
 * Reading queue drawer: the weekend list of projects the reader intends to
 * study properly, with a stage (to read / reading / done), a one-line research
 * goal and a hand-made order.
 *
 * The component is controlled: it never changes the queue itself, it only
 * reports what the reader asked for. Copy lives in this file so the queue can
 * ship in five languages without touching the shared dictionaries.
 */

import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { BookmarkSimple, CaretDown, CaretUp, Check, Path, Timer, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { formatStars } from "../lib/format";
import { getFocusTimerSession, subscribeFocusTimer } from "../store/focusTimer";
import { FocusTimerClock } from "./FocusTimerClock";
import { ReadingSessionLog } from "./ReadingSessionLog";
import { SpacedReviewSection } from "./SpacedReviewSection";
import { StudyScheduleExportBar } from "./StudyScheduleExportBar";
import type {
  ReadingQueueBatchResult,
  ReadingQueueEntry,
  ReadingQueueStatus,
} from "../lib/readingQueue";
import type { LearningPathSource } from "./LearningPathStudio";

/** The path builder, its dialog and their copy load on the first opening. */
const LearningPathStudio = lazy(() =>
  import("./LearningPathStudio").then((m) => ({ default: m.LearningPathStudio })),
);

/** The focus session planner loads on the first opening too. */
const FocusSessionHost = lazy(() =>
  import("./FocusSessionHost").then((m) => ({ default: m.FocusSessionHost })),
);

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

/** What the drawer knows about a repository it has not opened yet. */
export interface ReadingQueueRepoMeta {
  description?: string | null;
  language?: string | null;
  stars?: number;
}

/** Why a project could not be added. */
export type ReadingQueueAddError = "invalid" | "exists" | "full";

export interface ReadingQueueDrawerProps {
  /** The drawer is a pure projection of this flag. */
  open: boolean;
  /** The queue, in the reader's own order. */
  items: readonly ReadingQueueEntry[];
  /** Optional repository facts, keyed by `owner/repo`. */
  repoMetaByFullName?: Readonly<Record<string, ReadingQueueRepoMeta>>;
  /** One of the five supported locales; anything else falls back to English. */
  locale?: string;
  /** Opens the project somewhere else in the app. */
  onSelectRepo?: (fullName: string) => void;
  /** Moves a project to another stage. */
  onSetStatus: (fullName: string, status: ReadingQueueStatus) => void;
  /** Rewrites the research goal of a project. */
  onUpdateGoalNote?: (fullName: string, goalNote: string) => void;
  /** Moves a project one slot up or down. */
  onReorder: (fullName: string, direction: "up" | "down") => void;
  /** Adds what the reader typed; returns the reason when it cannot. Without it the form is hidden. */
  onAdd?: (input: string) => ReadingQueueAddError | null;
  /** `owner/repo` names offered while typing. */
  addSuggestions?: readonly string[];
  /** Drops a project from the queue. */
  onRemove: (fullName: string) => void;
  /** The starred library. Together with `onAddMany` it offers learning paths. */
  learningPathRepos?: readonly LearningPathSource[];
  /** Adds several projects at once and reports how many made it. */
  onAddMany?: (fullNames: readonly string[]) => Omit<ReadingQueueBatchResult, "items">;
  /** Empties the queue of finished projects. */
  onClearCompleted?: () => void;
  /** Shows a notice in the app, for the end of a focus block while the planner is closed. */
  onNotify?: (text: string) => void;
  /** Closes the drawer. */
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Localised copy                                                             */
/* -------------------------------------------------------------------------- */

export type ReadingQueueLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const READING_QUEUE_LOCALES: readonly ReadingQueueLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export interface ReadingQueueStrings {
  title: string;
  subtitle: string;
  close: string;
  empty: string;
  emptyHint: string;
  filterEmpty: string;
  progressLabel: string;
  progressText: (done: number, total: number) => string;
  filterLabel: string;
  filters: Record<"all" | ReadingQueueStatus, string>;
  statusLabels: Record<ReadingQueueStatus, string>;
  statusGroupLabel: (repo: string) => string;
  moveUp: (repo: string) => string;
  moveDown: (repo: string) => string;
  remove: (repo: string) => string;
  goalNoteLabel: string;
  goalNotePlaceholder: string;
  clearCompleted: string;
  learningPath: string;
  focusSession: string;
  addLabel: string;
  addPlaceholder: string;
  addButton: string;
  addErrors: Record<ReadingQueueAddError, string>;
}

export const READING_QUEUE_STRINGS: Record<ReadingQueueLocale, ReadingQueueStrings> = {
  "zh-TW": {
    title: "研讀清單",
    subtitle: "週末要細讀的專案",
    close: "關閉研讀清單",
    empty: "研讀清單還是空的。",
    emptyHint: "把真正想認真讀的專案釘選起來，週末就有方向了。",
    filterEmpty: "這個篩選裡沒有專案。",
    progressLabel: "研讀進度",
    progressText: (done, total) => "已完成 " + done + " / " + total,
    filterLabel: "依狀態篩選",
    filters: { all: "全部", queued: "待讀", reading: "研讀中", done: "已完成" },
    statusLabels: { queued: "待讀", reading: "研讀中", done: "已完成" },
    statusGroupLabel: (repo) => repo + " 的研讀狀態",
    moveUp: (repo) => "把 " + repo + " 往上移",
    moveDown: (repo) => "把 " + repo + " 往下移",
    remove: (repo) => "把 " + repo + " 移出研讀清單",
    goalNoteLabel: "研讀目標",
    goalNotePlaceholder: "例如：看它的 SQLite FTS 實作",
    clearCompleted: "清除已完成",
    learningPath: "產生學習路徑",
    focusSession: "時間盒排程",
    addLabel: "加入專案",
    addPlaceholder: "owner/repo 或 GitHub 網址",
    addButton: "加入",
    addErrors: {
      invalid: "請輸入 owner/repo 或 GitHub 專案網址。",
      exists: "這個專案已在研讀清單中。",
      full: "清單已滿。請先完成或移除一個專案。",
    },
  },
  "zh-CN": {
    title: "研读清单",
    subtitle: "周末要细读的项目",
    close: "关闭研读清单",
    empty: "研读清单还是空的。",
    emptyHint: "把真正想认真读的项目钉起来，周末就有方向了。",
    filterEmpty: "这个筛选里没有项目。",
    progressLabel: "研读进度",
    progressText: (done, total) => "已完成 " + done + " / " + total,
    filterLabel: "按状态筛选",
    filters: { all: "全部", queued: "待读", reading: "研读中", done: "已完成" },
    statusLabels: { queued: "待读", reading: "研读中", done: "已完成" },
    statusGroupLabel: (repo) => repo + " 的研读状态",
    moveUp: (repo) => "把 " + repo + " 往上移",
    moveDown: (repo) => "把 " + repo + " 往下移",
    remove: (repo) => "把 " + repo + " 移出研读清单",
    goalNoteLabel: "研读目标",
    goalNotePlaceholder: "例如：看它的 SQLite FTS 实现",
    clearCompleted: "清除已完成",
    learningPath: "生成学习路径",
    focusSession: "时间盒排程",
    addLabel: "加入项目",
    addPlaceholder: "owner/repo 或 GitHub 网址",
    addButton: "加入",
    addErrors: {
      invalid: "请输入 owner/repo 或 GitHub 项目网址。",
      exists: "这个项目已在研读清单中。",
      full: "清单已满。请先完成或移除一个项目。",
    },
  },
  en: {
    title: "Reading queue",
    subtitle: "Projects to study this weekend",
    close: "Close reading queue",
    empty: "Your reading queue is empty.",
    emptyHint: "Pin the projects you really want to study and the weekend gets a direction.",
    filterEmpty: "No projects in this filter.",
    progressLabel: "Reading progress",
    progressText: (done, total) => done + " of " + total + " done",
    filterLabel: "Filter by status",
    filters: { all: "All", queued: "To read", reading: "Reading", done: "Done" },
    statusLabels: { queued: "To read", reading: "Reading", done: "Done" },
    statusGroupLabel: (repo) => "Reading status of " + repo,
    moveUp: (repo) => "Move " + repo + " up",
    moveDown: (repo) => "Move " + repo + " down",
    remove: (repo) => "Remove " + repo + " from the reading queue",
    goalNoteLabel: "Research goal",
    goalNotePlaceholder: "e.g. read its SQLite FTS implementation",
    clearCompleted: "Clear completed",
    learningPath: "Build a learning path",
    focusSession: "Focus session",
    addLabel: "Add a project",
    addPlaceholder: "owner/repo or GitHub URL",
    addButton: "Add",
    addErrors: {
      invalid: "Enter owner/repo or the URL of a GitHub repository.",
      exists: "This project is already in the queue.",
      full: "The queue is full. Finish or remove a project first.",
    },
  },
  ja: {
    title: "読書キュー",
    subtitle: "週末にじっくり読むプロジェクト",
    close: "読書キューを閉じる",
    empty: "読書キューは空です。",
    emptyHint: "本気で読みたいプロジェクトをピン留めすると、週末の方向性が見えます。",
    filterEmpty: "この絞り込みにはプロジェクトがありません。",
    progressLabel: "読書の進捗",
    progressText: (done, total) => total + " 件中 " + done + " 件完了",
    filterLabel: "状態で絞り込む",
    filters: { all: "すべて", queued: "未読", reading: "読書中", done: "完了" },
    statusLabels: { queued: "未読", reading: "読書中", done: "完了" },
    statusGroupLabel: (repo) => repo + " の読書状態",
    moveUp: (repo) => repo + " を上へ",
    moveDown: (repo) => repo + " を下へ",
    remove: (repo) => "読書キューから " + repo + " を削除",
    goalNoteLabel: "読書の目的",
    goalNotePlaceholder: "例：SQLite FTS の実装を読む",
    clearCompleted: "完了分を消去",
    learningPath: "学習パスを作成",
    focusSession: "集中セッション",
    addLabel: "プロジェクトを追加",
    addPlaceholder: "owner/repo または GitHub の URL",
    addButton: "追加",
    addErrors: {
      invalid: "owner/repo または GitHub リポジトリの URL を入力してください。",
      exists: "このプロジェクトはすでにキューにあります。",
      full: "キューがいっぱいです。先にプロジェクトを完了するか削除してください。",
    },
  },
  ko: {
    title: "독서 큐",
    subtitle: "주말에 천천히 읽을 프로젝트",
    close: "독서 큐 닫기",
    empty: "독서 큐가 비어 있습니다.",
    emptyHint: "진짜로 읽고 싶은 프로젝트를 고정하면 주말에 방향이 생깁니다.",
    filterEmpty: "이 조건에 해당하는 프로젝트가 없습니다.",
    progressLabel: "독서 진행",
    progressText: (done, total) => total + "개 중 " + done + "개 완료",
    filterLabel: "상태로 거르기",
    filters: { all: "전체", queued: "읽을 예정", reading: "읽는 중", done: "완료" },
    statusLabels: { queued: "읽을 예정", reading: "읽는 중", done: "완료" },
    statusGroupLabel: (repo) => repo + "의 독서 상태",
    moveUp: (repo) => repo + " 위로",
    moveDown: (repo) => repo + " 아래로",
    remove: (repo) => "독서 큐에서 " + repo + " 제거",
    goalNoteLabel: "독서 목표",
    goalNotePlaceholder: "예: SQLite FTS 구현 읽기",
    clearCompleted: "완료 항목 지우기",
    learningPath: "학습 경로 만들기",
    focusSession: "집중 세션",
    addLabel: "프로젝트 추가",
    addPlaceholder: "owner/repo 또는 GitHub URL",
    addButton: "추가",
    addErrors: {
      invalid: "owner/repo 또는 GitHub 저장소 URL을 입력하세요.",
      exists: "이미 큐에 있는 프로젝트입니다.",
      full: "큐가 가득 찼습니다. 먼저 프로젝트를 완료하거나 제거하세요.",
    },
  },
};

/** Unknown locales fall back to English. */
export function resolveReadingQueueLocale(locale: string | undefined): ReadingQueueLocale {
  if (locale && (READING_QUEUE_LOCALES as readonly string[]).includes(locale)) {
    return locale as ReadingQueueLocale;
  }
  return "en";
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

export type ReadingQueueFilter = "all" | ReadingQueueStatus;

const FILTER_ORDER: readonly ReadingQueueFilter[] = ["all", "queued", "reading", "done"];

const STATUS_ORDER: readonly ReadingQueueStatus[] = ["queued", "reading", "done"];

/** One icon-only button: the label lives in `aria-label` and `title`. */
function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
      style={{ padding: 0 }}
    >
      {children}
    </button>
  );
}

export function ReadingQueueDrawer({
  open,
  items,
  repoMetaByFullName,
  locale,
  onSelectRepo,
  onSetStatus,
  onUpdateGoalNote,
  onReorder,
  onAdd,
  addSuggestions = [],
  onRemove,
  learningPathRepos,
  onAddMany,
  onClearCompleted,
  onNotify,
  onClose,
}: ReadingQueueDrawerProps) {
  const strings = READING_QUEUE_STRINGS[resolveReadingQueueLocale(locale)];
  const [filter, setFilter] = useState<ReadingQueueFilter>("all");
  /** Edited goal notes, kept locally until the app confirms them. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const [addInput, setAddInput] = useState("");
  const [addError, setAddError] = useState<ReadingQueueAddError | null>(null);

  const [studioOpen, setStudioOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const hasTimer = useSyncExternalStore(subscribeFocusTimer, () => getFocusTimerSession() !== null);

  const submitAdd = (event: FormEvent) => {
    event.preventDefault();
    if (!onAdd || !addInput.trim()) return;
    const failure = onAdd(addInput);
    setAddError(failure);
    if (failure) return;
    setAddInput("");
    // A new project is "to read"; another filter would hide it.
    setFilter("all");
  };

  const panelRef = useDialogFocus<HTMLDivElement>(open, { onClose });

  // A reopened drawer starts from the unfiltered list.
  useEffect(() => {
    if (open) return;
    setFilter("all");
    setStudioOpen(false);
    setFocusOpen(false);
  }, [open]);

  // Notes of projects that left the queue are dropped with them.
  useEffect(() => {
    setDrafts((prev) => {
      const names = new Set(items.map((item) => item.fullName.toLowerCase()));
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(prev)) {
        if (names.has(key)) next[key] = value;
      }
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [items]);

  const total = items.length;
  const done = items.filter((item) => item.status === "done").length;
  const visible = useMemo(
    () => (filter === "all" ? items.slice() : items.filter((item) => item.status === filter)),
    [filter, items],
  );

  if (!open) return null;

  const progressPercent = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={strings.title}
        data-testid="reading-queue-drawer"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
        className="drawer-panel relative z-10 flex h-full w-full max-w-[min(420px,92vw)] flex-col overflow-hidden"
        style={{ background: "var(--surface)", boxShadow: "var(--shadow-drawer)" }}
      >
        <div
          data-testid="reading-queue-header"
          className="flex shrink-0 items-start gap-3 border-b px-4 pb-3 pt-3.5 sm:px-5"
          style={{ background: "var(--surface-elevated)", borderColor: "var(--divider)" }}
        >
          <BookmarkSimple size={17} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 className="m-0 truncate text-[14px] font-semibold" style={{ color: "var(--ink)" }}>
              {strings.title}
            </h2>
            <p className="m-0 mt-0.5 truncate text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
              {strings.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={strings.close}
            title={strings.close}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="shrink-0 border-b px-4 pb-3 pt-3 sm:px-5" style={{ borderColor: "var(--divider)" }}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium" style={{ color: "var(--ink-secondary)" }}>
              {strings.progressLabel}
            </span>
            <span
              data-testid="reading-queue-progress-text"
              className="tabular text-[12px]"
              style={{ color: "var(--ink-muted)" }}
            >
              {strings.progressText(done, total)}
            </span>
          </div>
          <div
            data-testid="reading-queue-progress"
            role="progressbar"
            aria-label={strings.progressLabel}
            aria-valuemin={0}
            aria-valuemax={Math.max(total, 1)}
            aria-valuenow={done}
            aria-valuetext={strings.progressText(done, total)}
            className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
            style={{ background: "var(--surface-subtle)" }}
          >
            <div
              className="h-full rounded-full"
              style={{ width: progressPercent + "%", background: "var(--status-ok)" }}
            />
          </div>

          <div
            role="group"
            aria-label={strings.filterLabel}
            data-testid="reading-queue-filters"
            className="mt-3 flex flex-wrap gap-1.5"
          >
            {FILTER_ORDER.map((id) => {
              const selected = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected}
                  data-filter={id}
                  onClick={() => setFilter(id)}
                  className="btn-secondary h-7 px-2.5 text-[12px] font-medium"
                  style={{
                    borderColor: selected ? "var(--ink)" : "var(--border-strong)",
                    color: selected ? "var(--ink)" : undefined,
                  }}
                >
                  {strings.filters[id]}
                </button>
              );
            })}
          </div>
        </div>

        {onAdd && (
          <form
            onSubmit={submitAdd}
            data-testid="reading-queue-add"
            className="shrink-0 border-b px-4 py-3 sm:px-5"
            style={{ borderColor: "var(--divider)" }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <input
                type="text"
                value={addInput}
                onChange={(event) => {
                  setAddInput(event.target.value);
                  setAddError(null);
                }}
                aria-label={strings.addLabel}
                aria-invalid={addError !== null}
                aria-describedby={addError ? "reading-queue-add-error" : undefined}
                placeholder={strings.addPlaceholder}
                list="reading-queue-suggestions"
                autoComplete="off"
                spellCheck={false}
                className="field-input h-8 min-w-0 flex-1 text-[12.5px]"
              />
              <datalist id="reading-queue-suggestions">
                {addSuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              <button
                type="submit"
                disabled={!addInput.trim()}
                className="btn-secondary h-8 shrink-0 px-3 text-[12.5px]"
              >
                {strings.addButton}
              </button>
            </div>
            {addError && (
              <p
                id="reading-queue-add-error"
                role="alert"
                className="m-0 mt-1.5 text-[12px]"
                style={{ color: "var(--status-danger)" }}
              >
                {strings.addErrors[addError]}
              </p>
            )}
          </form>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
          {items.length > 0 && (
            <SpacedReviewSection
              items={items}
              locale={resolveReadingQueueLocale(locale)}
              onSelectRepo={onSelectRepo}
            />
          )}
          <ReadingSessionLog locale={resolveReadingQueueLocale(locale)} />
          {items.length === 0 ? (
            <div
              data-testid="reading-queue-empty"
              className="rounded-[var(--radius-md)] border border-solid px-3 py-4"
              style={{ borderColor: "var(--border)", background: "var(--surface-subtle)" }}
            >
              <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                {strings.empty}
              </p>
              <p className="m-0 mt-1 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
                {strings.emptyHint}
              </p>
            </div>
          ) : visible.length === 0 ? (
            <p
              data-testid="reading-queue-filter-empty"
              className="m-0 px-1 py-3 text-[12.5px]"
              style={{ color: "var(--ink-muted)" }}
            >
              {strings.filterEmpty}
            </p>
          ) : (
            <ul data-testid="reading-queue-list" className="m-0 flex list-none flex-col gap-2 p-0">
              {visible.map((item) => {
                const meta = repoMetaByFullName?.[item.fullName];
                const noteKey = item.fullName.toLowerCase();
                const note = drafts[noteKey] ?? item.goalNote;
                const position = items.findIndex(
                  (entry) => entry.fullName.toLowerCase() === noteKey,
                );
                return (
                  <li
                    key={noteKey}
                    data-testid="reading-queue-item"
                    data-fullname={item.fullName}
                    data-status={item.status}
                    className="min-w-0 rounded-[var(--radius-md)] border border-solid px-2.5 py-2.5"
                    style={{ borderColor: "var(--border)", background: "var(--surface-subtle)" }}
                  >
                    <div className="flex min-w-0 items-start gap-1.5">
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onSelectRepo?.(item.fullName)}
                          title={item.fullName}
                          className="btn-ghost h-auto min-w-0 max-w-full truncate px-1 py-0.5 text-left text-[13px] font-medium"
                          style={{ color: "var(--ink)" }}
                        >
                          {item.fullName}
                        </button>
                        {(meta?.language || meta?.stars !== undefined) && (
                          <p
                            className="m-0 mt-0.5 truncate px-1 text-[11.5px]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {[
                              meta.language,
                              meta.stars !== undefined ? formatStars(meta.stars) + " ★" : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                        {meta?.description && (
                          <p
                            title={meta.description}
                            className="m-0 mt-0.5 truncate px-1 text-[11.5px]"
                            style={{ color: "var(--ink-faint)" }}
                          >
                            {meta.description}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <IconButton
                          label={strings.moveUp(item.fullName)}
                          onClick={() => onReorder(item.fullName, "up")}
                          disabled={position <= 0}
                        >
                          <CaretUp size={14} aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label={strings.moveDown(item.fullName)}
                          onClick={() => onReorder(item.fullName, "down")}
                          disabled={position < 0 || position >= items.length - 1}
                        >
                          <CaretDown size={14} aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          label={strings.remove(item.fullName)}
                          onClick={() => onRemove(item.fullName)}
                        >
                          <X size={14} aria-hidden="true" />
                        </IconButton>
                      </div>
                    </div>

                    <div
                      role="group"
                      aria-label={strings.statusGroupLabel(item.fullName)}
                      className="mt-2 flex flex-wrap gap-1"
                    >
                      {STATUS_ORDER.map((status) => {
                        const selected = item.status === status;
                        return (
                          <button
                            key={status}
                            type="button"
                            aria-pressed={selected}
                            data-status-option={status}
                            onClick={() => onSetStatus(item.fullName, status)}
                            className="btn-secondary h-7 px-2 text-[11.5px] font-medium"
                            style={{
                              borderColor: selected ? "var(--ink)" : "var(--border-strong)",
                              color: selected ? "var(--ink)" : undefined,
                            }}
                          >
                            {selected && <Check size={11} weight="bold" aria-hidden="true" />}
                            {strings.statusLabels[status]}
                          </button>
                        );
                      })}
                    </div>

                    <input
                      type="text"
                      value={note}
                      maxLength={200}
                      placeholder={strings.goalNotePlaceholder}
                      aria-label={strings.goalNoteLabel + ": " + item.fullName}
                      onChange={(event) => {
                        const value = event.target.value;
                        setDrafts((prev) => ({ ...prev, [noteKey]: value }));
                        onUpdateGoalNote?.(item.fullName, value);
                      }}
                      className="field-input mt-2 block w-full text-[12.5px]"
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {items.length > 0 && (
          <StudyScheduleExportBar
            items={items}
            repoMetaByFullName={repoMetaByFullName}
            locale={resolveReadingQueueLocale(locale)}
          />
        )}

        <div
          data-testid="reading-queue-footer"
          className="flex shrink-0 flex-wrap items-center gap-2 border-t px-4 py-3 sm:px-5"
          style={{ background: "var(--surface-elevated)", borderColor: "var(--divider)" }}
        >
          {learningPathRepos && onAddMany && (
            <button
              type="button"
              onClick={() => setStudioOpen(true)}
              aria-haspopup="dialog"
              data-testid="reading-queue-learning-path"
              className="btn-secondary h-8 px-3 text-[12.5px] [@media(hover:none)]:h-10"
            >
              <Path size={14} aria-hidden="true" className="shrink-0" />
              {strings.learningPath}
            </button>
          )}
          {(items.length > 0 || hasTimer) && (
            <button
              type="button"
              onClick={() => setFocusOpen(true)}
              aria-haspopup="dialog"
              data-testid="reading-queue-focus-session"
              className="btn-secondary h-8 px-3 text-[12.5px] [@media(hover:none)]:h-10"
            >
              <Timer size={14} aria-hidden="true" className="shrink-0" />
              {strings.focusSession}
              <FocusTimerClock />
            </button>
          )}
          <button
            type="button"
            onClick={() => onClearCompleted?.()}
            disabled={done === 0}
            data-testid="reading-queue-clear-completed"
            className="btn-secondary ml-auto h-8 px-3 text-[12.5px]"
          >
            {strings.clearCompleted}
          </button>
        </div>
      </div>

      {/* Outside the panel: React would pass its Escape on to the drawer and close both. */}
      {studioOpen && learningPathRepos && onAddMany && (
        <Suspense fallback={null}>
          <LearningPathStudio
            locale={resolveReadingQueueLocale(locale)}
            repos={learningPathRepos}
            onSelectRepo={onSelectRepo}
            onAddMany={onAddMany}
            onClose={() => setStudioOpen(false)}
          />
        </Suspense>
      )}
      {focusOpen && (
        <Suspense fallback={null}>
          <FocusSessionHost
            locale={resolveReadingQueueLocale(locale)}
            items={items}
            onOpenRepo={onSelectRepo}
            onNotify={onNotify}
            onClose={() => setFocusOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default ReadingQueueDrawer;
