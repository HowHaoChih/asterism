import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowRight,
  BookmarkSimple,
  CaretUp,
  Check,
  GithubLogo,
  NotePencil,
  Star,
  X,
} from "@phosphor-icons/react";
import {
  buildHeuristicBrief,
  type AsterismState,
  type DecisionKind,
  type SupportedLocale,
} from "@asterism/core";
import { EditorialText } from "../../components/EditorialText";
import { UserAvatar } from "../../components/UserAvatar";
import { isTopmostDialog, useDialogFocus } from "../../hooks/useDialogFocus";
import { t } from "../../i18n";
import { formatRelativeTime, formatStars, languageColor } from "../../lib/format";
import { ghostExit, prefersReducedMotion } from "../../lib/motion";
import { cleanRepoDescription } from "../../lib/repoText";
import { isBlankRepo } from "../../store/quickCapture";
import { aggregateStarredBy } from "../library/model";
import { explainSignal } from "./explainSignal";
import { collectAvatarUrls, isTextEntryTarget } from "./helpers";
import { LicenseBadge } from "./RepoMeta";
import { ResonanceTrack } from "./ResonanceTrack";
import type { UnifiedRow } from "./types";

/** One sitting: about a minute of S and X. A longer list continues with the next batch. */
export const ZEN_BATCH_SIZE = 15;

const MAX_PEOPLE = 8;
const MAX_TOPICS = 6;
const MAX_HIGHLIGHTS = 3;

/** Read by the toast in App, which has to stay clear of the action bar. */
const TOAST_OFFSET_PROPERTY = "--batch-bar-offset";
const TOAST_OFFSET = "56px";

interface ZenCopy {
  title: string;
  progress: string;
  handled: (count: number) => string;
  exit: string;
  resonance: string;
  noCurators: string;
  more: (count: number) => string;
  brief: string;
  byAi: string;
  byRules: string;
  why: string;
  updated: (when: string) => string;
  addNote: string;
  noteLabel: string;
  notePlaceholder: string;
  noteHint: string;
  actions: string;
  previous: string;
  next: string;
  undo: string;
  openGithub: string;
  kept: string;
  skipped: string;
  clearTitle: string;
  clearBody: string;
  batchTitle: string;
  batchBody: (count: number) => string;
  nextBatch: (count: number) => string;
  back: string;
}

/** Kept here, not in the shared catalogue: only this lazy chunk needs it. */
const COPY: Record<SupportedLocale, ZenCopy> = {
  "zh-TW": {
    title: "專注分診",
    progress: "分診進度",
    handled: (count) => `已完成 ${count}`,
    exit: "離開專注分診",
    resonance: "策展人共振",
    noCurators: "追蹤的人還沒有按星，這個專案來自熱門榜。",
    more: (count) => `另有 ${count} 位`,
    brief: "編輯部摘要",
    byAi: "AI 撰寫",
    byRules: "本地整理",
    why: "為什麼值得看",
    updated: (when) => `更新於 ${when}`,
    addNote: "寫筆記",
    noteLabel: "個人筆記",
    notePlaceholder: "一句話記下你的想法…",
    noteHint: "收錄或略過時一併儲存，按 Esc 回到卡片。",
    actions: "分診動作",
    previous: "上一張",
    next: "下一張",
    undo: "復原上一步",
    openGithub: "在 GitHub 開啟",
    kept: "已收錄",
    skipped: "已略過",
    clearTitle: "本批訊號已清零",
    clearBody: "這份清單已經全部看完，下次同步後再來。",
    batchTitle: "這一批看完了",
    batchBody: (count) => `清單裡還有 ${count} 個專案，可以繼續，也可以先休息。`,
    nextBatch: (count) => `繼續下 ${count} 個`,
    back: "返回探索",
  },
  "zh-CN": {
    title: "专注分诊",
    progress: "分诊进度",
    handled: (count) => `已完成 ${count}`,
    exit: "离开专注分诊",
    resonance: "策展人共振",
    noCurators: "关注的人还没有加星，这个项目来自热门榜。",
    more: (count) => `另有 ${count} 位`,
    brief: "编辑部摘要",
    byAi: "AI 撰写",
    byRules: "本地整理",
    why: "为什么值得看",
    updated: (when) => `更新于 ${when}`,
    addNote: "写笔记",
    noteLabel: "个人笔记",
    notePlaceholder: "一句话记下你的想法…",
    noteHint: "收录或略过时一并保存，按 Esc 回到卡片。",
    actions: "分诊操作",
    previous: "上一张",
    next: "下一张",
    undo: "撤销上一步",
    openGithub: "在 GitHub 打开",
    kept: "已收录",
    skipped: "已略过",
    clearTitle: "本批信号已清零",
    clearBody: "这份列表已经全部看完，下次同步后再来。",
    batchTitle: "这一批看完了",
    batchBody: (count) => `列表里还有 ${count} 个项目，可以继续，也可以先休息。`,
    nextBatch: (count) => `继续下 ${count} 个`,
    back: "返回探索",
  },
  en: {
    title: "Focus triage",
    progress: "Triage progress",
    handled: (count) => `${count} done`,
    exit: "Leave focus triage",
    resonance: "Curator resonance",
    noCurators: "Nobody you follow has starred this yet. It comes from the trending list.",
    more: (count) => `${count} more`,
    brief: "Editor's brief",
    byAi: "Written by AI",
    byRules: "Compiled locally",
    why: "Why it's trending",
    updated: (when) => `Updated ${when}`,
    addNote: "Add note",
    noteLabel: "Personal note",
    notePlaceholder: "Your thought in one line…",
    noteHint: "Stored when you save or skip. Esc returns to the card.",
    actions: "Triage actions",
    previous: "Previous",
    next: "Next",
    undo: "Undo last step",
    openGithub: "Open on GitHub",
    kept: "Saved",
    skipped: "Skipped",
    clearTitle: "All caught up",
    clearBody: "You have seen everything in this list. Come back after the next sync.",
    batchTitle: "Batch complete",
    batchBody: (count) => `Still in this list: ${count}. Carry on, or take a break.`,
    nextBatch: (count) => `Continue with ${count}`,
    back: "Back to Explore",
  },
  ja: {
    title: "集中トリアージ",
    progress: "トリアージの進捗",
    handled: (count) => `${count} 件完了`,
    exit: "集中トリアージを終了",
    resonance: "キュレーターの共鳴",
    noCurators: "フォロー中の人はまだスターしていません。トレンドからの項目です。",
    more: (count) => `ほか ${count} 人`,
    brief: "編集部の要約",
    byAi: "AI が作成",
    byRules: "ローカルで作成",
    why: "注目の理由",
    updated: (when) => `${when}に更新`,
    addNote: "メモを書く",
    noteLabel: "個人メモ",
    notePlaceholder: "思ったことをひとことで…",
    noteHint: "保存またはスキップと同時に記録されます。Esc でカードに戻ります。",
    actions: "トリアージ操作",
    previous: "前へ",
    next: "次へ",
    undo: "直前の操作を取り消す",
    openGithub: "GitHub で開く",
    kept: "保存済み",
    skipped: "スキップ済み",
    clearTitle: "すべて確認しました",
    clearBody: "このリストはすべて確認済みです。次の同期後にまたどうぞ。",
    batchTitle: "このまとまりは完了です",
    batchBody: (count) => `リストにはあと ${count} 件あります。続けても、休んでもかまいません。`,
    nextBatch: (count) => `次の ${count} 件へ`,
    back: "探索に戻る",
  },
  ko: {
    title: "집중 분류",
    progress: "분류 진행률",
    handled: (count) => `${count}개 완료`,
    exit: "집중 분류 나가기",
    resonance: "큐레이터 공명",
    noCurators: "팔로우한 사람 중 아직 스타한 사람이 없습니다. 트렌드에서 온 항목입니다.",
    more: (count) => `외 ${count}명`,
    brief: "편집부 요약",
    byAi: "AI 작성",
    byRules: "로컬 정리",
    why: "주목받는 이유",
    updated: (when) => `${when} 업데이트`,
    addNote: "메모 쓰기",
    noteLabel: "개인 메모",
    notePlaceholder: "생각을 한 줄로 남기세요…",
    noteHint: "보관하거나 건너뛸 때 함께 저장됩니다. Esc를 누르면 카드로 돌아갑니다.",
    actions: "분류 작업",
    previous: "이전",
    next: "다음",
    undo: "마지막 작업 취소",
    openGithub: "GitHub에서 열기",
    kept: "보관함",
    skipped: "건너뜀",
    clearTitle: "모두 확인했습니다",
    clearBody: "이 목록을 모두 확인했습니다. 다음 동기화 후에 다시 오세요.",
    batchTitle: "이번 묶음을 마쳤습니다",
    batchBody: (count) => `목록에 ${count}개가 더 있습니다. 계속하거나 잠시 쉬어도 됩니다.`,
    nextBatch: (count) => `다음 ${count}개 계속`,
    back: "탐색으로 돌아가기",
  },
};

export interface ZenTriageModalProps {
  locale: SupportedLocale;
  /** The list behind the dialog, live: decided repos leave it. */
  rows: readonly UnifiedRow[];
  state: Pick<
    AsterismState,
    "config" | "events" | "decisions" | "briefsByLang" | "decisionAnnotations"
  >;
  /** Notes not stored yet, by repo. Owned by the caller, so leaving the dialog keeps them. */
  noteDrafts: Map<string, string>;
  onDecide: (repo: string, decision: DecisionKind, reason?: string) => void;
  /** Stores the note as a note. Without it the note travels as the reason of the decision. */
  onUpdateNote?: (repo: string, note: string, tags: string[]) => void;
  onUndoLast: () => false | Promise<string | undefined>;
  onClose: () => void;
}

/** Drawn by CSS: as text the key would count as part of the visible label of its button. */
function Key({ children, onAccent = false }: { children: string; onAccent?: boolean }) {
  return (
    <kbd
      aria-hidden="true"
      data-key={children}
      className={`kbd-key shrink-0 after:content-[attr(data-key)] [@media(hover:none)]:hidden ${
        onAccent ? "kbd-on-accent" : ""
      }`}
    />
  );
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 flex min-h-4 items-center justify-between gap-3 text-[12px] leading-[1.4] text-[var(--ink-muted)]">
      <h3 className="m-0 text-[12px] font-semibold">{children}</h3>
      {aside}
    </div>
  );
}

const pickBatch = (rows: readonly UnifiedRow[], decisions: AsterismState["decisions"]) =>
  rows.filter((row) => !decisions[row.repoFullName]).slice(0, ZEN_BATCH_SIZE);

/**
 * Focus triage: the current list, one card at a time, driven by single keys. It never calls a
 * model. A stored brief is shown as it is; without one, core compiles a local brief on the spot.
 */
export function ZenTriageModal({
  locale,
  rows,
  state,
  noteDrafts,
  onDecide,
  onUpdateNote,
  onUndoLast,
  onClose,
}: ZenTriageModalProps) {
  const copy = COPY[locale];
  const { config, decisions, events } = state;
  // Fixed while it is worked through, so positions and the total never shift.
  const [batch, setBatch] = useState(() => pickBatch(rows, decisions));
  const [index, setIndex] = useState(0);
  /** Decisions made here, newest last. `Z` never reaches further back than this dialog. */
  const [history, setHistory] = useState<string[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  /** Folded by touch. Otherwise a note with text stays on the card. */
  const [noteFolded, setNoteFolded] = useState(false);
  const [, redraw] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const backRef = useRef<HTMLButtonElement | null>(null);
  /** Side the next card comes from: 1 = right, -1 = left, 0 = no movement. */
  const directionRef = useRef(0);

  const close = () => {
    ghostExit(backdropRef.current, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
    onClose();
  };
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose: close });

  const isDecided = (row: UnifiedRow) => Boolean(decisions[row.repoFullName]);
  const handled = batch.filter(isDecided).length;
  const kept = batch.filter((row) => decisions[row.repoFullName]?.decision === "keep").length;
  const done = handled === batch.length;
  const remaining = rows.filter((row) => !isDecided(row)).length;

  const snapshot = batch[Math.min(index, batch.length - 1)];
  // The live row carries a summary that arrived in the meantime.
  const row = snapshot && (rows.find((r) => r.repoFullName === snapshot.repoFullName) ?? snapshot);
  const repoName = done ? null : (row?.repoFullName ?? null);
  const decision = row ? decisions[row.repoFullName] : undefined;
  const draft = row ? (noteDrafts.get(row.repoFullName) ?? "") : "";

  const avatarUrls = useMemo(() => collectAvatarUrls(config.tastemakers), [config.tastemakers]);
  const starsByRepo = useMemo(() => aggregateStarredBy(events), [events]);
  const people = useMemo(() => {
    if (!row) return [];
    const me = config.me?.toLowerCase();
    // Rows of some tabs only know the newest star; the events know one date per person.
    const known = (starsByRepo[row.repoFullName] ?? []).filter(
      ({ login }) => login.toLowerCase() !== me,
    );
    return known.length > 0 ? known : row.starredBy;
  }, [row, starsByRepo, config.me]);

  const stored = row ? state.briefsByLang?.[locale]?.[row.repoFullName] : undefined;
  const brief = useMemo(
    () =>
      row &&
      (stored ??
        buildHeuristicBrief({
          repo: row.repo,
          existingSummary: row.summary ?? undefined,
          starredBy: people,
          userLibraryRepos: [],
          language: locale,
        })),
    [row, stored, people, locale],
  );

  const goTo = (next: number, direction: number) => {
    directionRef.current = direction;
    setNoteOpen(false);
    setNoteFolded(false);
    setIndex(next);
  };

  const move = (delta: 1 | -1) => {
    const next = index + delta;
    if (!done && next >= 0 && next < batch.length) goTo(next, delta);
  };

  const decide = (kind: DecisionKind) => {
    if (done || !row) return;
    const note = draft.trim();
    const x = kind === "keep" ? 40 : -40;
    ghostExit(
      cardRef.current,
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: `translateX(${x}px)` },
      ],
      { duration: 160 },
    );
    if (note && onUpdateNote) {
      const { repoFullName } = row;
      const known = decisions[repoFullName] ?? state.decisionAnnotations?.[repoFullName];
      onDecide(repoFullName, kind);
      // After the decision: a note belongs to it, and tags written earlier must stay.
      onUpdateNote(repoFullName, note, known?.tags ?? []);
    } else if (note) onDecide(row.repoFullName, kind, note);
    else onDecide(row.repoFullName, kind);
    setHistory((prev) => [...prev, row.repoFullName]);
    // Forward first, then back to the cards that were put off.
    const open = (i: number) => i !== index && !isDecided(batch[i]);
    const order = batch.map((_, i) => (index + i) % batch.length);
    goTo(order.find(open) ?? index, 1);
  };

  const undo = () => {
    if (!history.some((repo) => decisions[repo])) return;
    const request = onUndoLast();
    if (!request) return;
    void request.then((repo) => {
      if (!repo) return;
      setHistory((current) => {
        const index = current.lastIndexOf(repo);
        return index < 0 ? current : current.slice(0, index);
      });
      const index = batch.findIndex((item) => item.repoFullName === repo);
      if (index >= 0) goTo(index, -1);
    });
  };

  const openGithub = () => {
    if (!done && row) window.open(row.repo.htmlUrl, "_blank", "noopener,noreferrer");
  };

  const openNote = () => {
    if (done) return;
    setNoteOpen(true);
    setNoteFolded(false);
    noteRef.current?.focus();
  };

  const continueWithNext = () => {
    setBatch(pickBatch(rows, decisions));
    setHistory([]);
    goTo(0, 1);
  };

  const onKeyRef = useRef<(ev: KeyboardEvent) => void>(() => {});
  onKeyRef.current = (ev) => {
    if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (!isTopmostDialog(panelRef.current) || isTextEntryTarget(ev.target as HTMLElement)) return;
    const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    const actions: Record<string, () => void> = {
      s: () => decide("keep"),
      x: () => decide("skip"),
      z: undo,
      o: openGithub,
      n: openNote,
      j: () => move(1),
      k: () => move(-1),
      ArrowRight: () => move(1),
      ArrowLeft: () => move(-1),
    };
    if (!Object.hasOwn(actions, key)) return;
    ev.preventDefault();
    // A key held down may leaf through the cards, but must never decide them.
    const leafs = key === "j" || key === "k" || key.startsWith("Arrow");
    if (!ev.repeat || leafs) actions[key]();
  };
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => onKeyRef.current(ev);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(TOAST_OFFSET_PROPERTY, TOAST_OFFSET);
    return () => {
      root.style.removeProperty(TOAST_OFFSET_PROPERTY);
    };
  }, []);

  // A new card starts at its top and slides in; decoration only, the keys never wait for it.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    const direction = directionRef.current;
    directionRef.current = 0;
    if (!direction || prefersReducedMotion()) return;
    cardRef.current?.animate?.(
      [{ opacity: 0, transform: `translateX(${direction * 20}px)` }, { opacity: 1, transform: "none" }],
      { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }, [repoName]);

  useEffect(() => {
    if (!noteOpen) return;
    const field = noteRef.current;
    // Opened again: go on writing after the text.
    if (field && field !== document.activeElement) {
      field.setSelectionRange(field.value.length, field.value.length);
    }
    field?.focus({ preventScroll: true });
    // Unlike focus(), this respects the scroll margin that keeps the field clear of the toast.
    noteRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [noteOpen]);

  // The control that had the focus can leave with its card; the keyboard stays in the dialog.
  useEffect(() => {
    if (repoName === null) backRef.current?.focus({ preventScroll: true });
    else if (!panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [repoName, panelRef]);

  /** Back to the card, where the keys decide again. The text stays in the drafts. */
  const leaveNote = () => {
    setNoteOpen(false);
    panelRef.current?.focus({ preventScroll: true });
  };

  const onNoteKeyDown = (ev: ReactKeyboardEvent) => {
    if (ev.key !== "Escape") return;
    // Esc that only dismisses an IME candidate closes neither the note nor the dialog.
    ev.stopPropagation();
    if (ev.nativeEvent.isComposing) return;
    ev.preventDefault();
    leaveNote();
  };

  const iconButton = (
    label: string,
    key: string,
    shortcuts: string,
    icon: ReactNode,
    onClick: () => void,
    disabled: boolean,
    className = "",
  ) => (
    <button
      type="button"
      onClick={onClick}
      // Not `disabled`: that would drop the keyboard focus at both ends of the batch.
      aria-disabled={disabled}
      aria-label={label}
      aria-keyshortcuts={shortcuts}
      title={label}
      className={`btn-ghost h-10 shrink-0 aria-disabled:cursor-default aria-disabled:opacity-40 ${className}`}
      style={{ padding: "0 9px", gap: 6 }}
    >
      {icon}
      <span className="hidden md:inline-flex">
        <Key>{key}</Key>
      </span>
    </button>
  );

  const [owner, name] = (row?.repoFullName ?? "/").split("/", 2);
  const why = row && brief ? (brief.whyTrending ?? explainSignal(locale, row)[0]) : undefined;
  const oneLiner = cleanRepoDescription(brief?.oneLiner) || t(locale, "explore.noDescription");
  const highlights = (brief?.highlights ?? [])
    .filter((item) => item !== why && item !== brief?.oneLiner)
    .slice(0, MAX_HIGHLIGHTS);

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
      data-testid="zen-triage"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col text-[var(--ink)]"
    >
      <div
        ref={backdropRef}
        aria-hidden="true"
        className="modal-enter absolute inset-0 -z-10 bg-[var(--surface-canvas)]"
      />

      <header className="shrink-0">
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <h2 className="m-0 min-w-0 truncate text-[13px] font-semibold">{copy.title}</h2>
          <span
            data-testid="zen-count"
            className="tabular ml-auto whitespace-nowrap text-[13px] font-semibold"
          >
            {done ? batch.length : index + 1} / {batch.length}
          </span>
          <span
            data-testid="zen-handled"
            className="tabular whitespace-nowrap text-[12.5px] text-[var(--ink-muted)]"
          >
            {copy.handled(handled)}
          </span>
          <button
            type="button"
            onClick={close}
            aria-label={copy.exit}
            aria-keyshortcuts="Escape"
            title={copy.exit}
            className="btn-ghost h-10 shrink-0"
            style={{ padding: "0 9px", gap: 6 }}
          >
            <X size={15} aria-hidden="true" />
            <Key>Esc</Key>
          </button>
        </div>
        <div
          role="progressbar"
          aria-label={copy.progress}
          aria-valuemin={0}
          aria-valuemax={batch.length}
          aria-valuenow={handled}
          className="h-[2px] bg-[var(--divider)]"
        >
          <div
            className="h-full origin-left bg-[var(--starlight)] transition-transform duration-200 motion-reduce:transition-none"
            style={{ transform: `scaleX(${batch.length ? handled / batch.length : 1})` }}
          />
        </div>
        <p role="status" className="sr-only">
          {repoName ? `${index + 1} / ${batch.length} ${repoName}` : ""}
        </p>
      </header>

      <div
        ref={scrollRef}
        // Reachable by keyboard, so a long card can be scrolled.
        tabIndex={0}
        role="group"
        aria-label={repoName ?? copy.title}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-24 pt-6 focus-visible:-outline-offset-2 sm:px-6 sm:pt-10"
      >
        {repoName && row && brief ? (
          <article
            key={repoName}
            ref={cardRef}
            data-testid="zen-card"
            data-repo={repoName}
            className="mx-auto my-auto w-full max-w-2xl shrink-0 rounded-[var(--radius-lg)] bg-[var(--surface)] px-5 py-6 sm:px-9 sm:py-8"
            style={{ boxShadow: "var(--shadow-card-hover)" }}
          >
            <div className="flex items-start justify-between gap-4">
              <h3 className="m-0 min-w-0 text-[22px] font-semibold leading-[1.3] tracking-[-0.02em] sm:text-[26px]">
                <a
                  href={row.repo.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--ink)] no-underline [overflow-wrap:anywhere] hover:underline"
                >
                  <span className="block text-[13px] font-normal leading-[1.5] tracking-normal text-[var(--ink-muted)]">
                    {owner}/
                  </span>
                  {name}
                </a>
              </h3>
              {decision && (
                <span data-testid="zen-status" className="badge-subtle shrink-0">
                  {decision.decision === "keep" ? copy.kept : copy.skipped}
                </span>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-[var(--ink-secondary)]">
              {row.repo.language && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: languageColor(row.repo.language) }}
                  />
                  {row.repo.language}
                </span>
              )}
              <span className="tabular inline-flex items-center gap-1">
                <Star size={13} aria-hidden="true" />
                {isBlankRepo(row.repo) ? "–" : formatStars(row.repo.stars)}
              </span>
              {row.repo.pushedAt && (
                <span title={row.repo.pushedAt.slice(0, 10)}>
                  {copy.updated(formatRelativeTime(row.repo.pushedAt, locale))}
                </span>
              )}
              <LicenseBadge locale={locale} license={row.repo.license} />
              {row.repo.archived && (
                <span className="badge-subtle">{t(locale, "explore.archived")}</span>
              )}
            </div>
            {row.repo.topics.length > 0 && (
              <p className="font-mono-code m-0 mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-[var(--ink-muted)]">
                {row.repo.topics.slice(0, MAX_TOPICS).map((topic) => (
                  <span key={topic} className="[overflow-wrap:anywhere]">
                    #{topic}
                  </span>
                ))}
              </p>
            )}

            <section className="mt-7" data-testid="zen-brief">
              <SectionTitle
                aside={<span>{brief.mode === "agent" ? copy.byAi : copy.byRules}</span>}
              >
                {copy.brief}
              </SectionTitle>
              <p className="m-0 text-pretty break-words text-[16px] leading-[1.75]">
                <EditorialText>{oneLiner}</EditorialText>
              </p>
              {highlights.length > 0 && (
                <ul className="m-0 mt-3 list-none space-y-1.5 p-0 text-[14px] leading-[1.7] text-[var(--ink-secondary)]">
                  {highlights.map((item) => (
                    <li key={item} className="grid grid-cols-[14px_1fr]">
                      <span
                        aria-hidden="true"
                        className="mt-[0.75em] h-1 w-1 rounded-full bg-[var(--ink-faint)]"
                      />
                      <span className="min-w-0 break-words">
                        <EditorialText>{item}</EditorialText>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {why && (
              <section className="mt-6" data-testid="zen-why">
                <SectionTitle>{copy.why}</SectionTitle>
                <p className="m-0 break-words text-[14px] leading-[1.7] text-[var(--ink-secondary)]">
                  <EditorialText>{why}</EditorialText>
                </p>
              </section>
            )}

            <section className="mt-6" data-testid="zen-resonance">
              <SectionTitle
                aside={
                  people.length > 1 && <ResonanceTrack locale={locale} stars={people} days={180} />
                }
              >
                {copy.resonance}
              </SectionTitle>
              {people.length === 0 ? (
                <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-muted)]">
                  {copy.noCurators}
                </p>
              ) : (
                <ul className="m-0 grid list-none grid-cols-1 gap-x-6 gap-y-2 p-0 text-[13px] sm:grid-cols-2">
                  {people.slice(0, MAX_PEOPLE).map(({ login, starredAt }) => (
                    <li key={login} className="flex min-w-0 items-center gap-2.5">
                      <UserAvatar
                        login={login}
                        avatarUrl={avatarUrls.get(login.toLowerCase())}
                        size={24}
                      />
                      <span className="min-w-0 truncate font-medium">@{login}</span>
                      <time
                        dateTime={starredAt}
                        title={starredAt.slice(0, 10)}
                        className="tabular ml-auto shrink-0 text-[12px] text-[var(--ink-muted)]"
                      >
                        {formatRelativeTime(starredAt, locale)}
                      </time>
                    </li>
                  ))}
                  {people.length > MAX_PEOPLE && (
                    <li className="text-[12px] leading-6 text-[var(--ink-muted)]">
                      {copy.more(people.length - MAX_PEOPLE)}
                    </li>
                  )}
                </ul>
              )}
            </section>

            <div className="mt-6 border-0 border-t border-solid border-[var(--divider)] pt-4">
              {noteOpen || (draft && !noteFolded) ? (
                <>
                  <textarea
                    ref={noteRef}
                    value={draft}
                    rows={2}
                    onChange={(ev) => {
                      noteDrafts.set(repoName, ev.target.value);
                      redraw((n) => n + 1);
                    }}
                    onFocus={() => setNoteOpen(true)}
                    onKeyDown={onNoteKeyDown}
                    aria-label={copy.noteLabel}
                    aria-keyshortcuts="N"
                    aria-describedby="zen-note-hint"
                    placeholder={copy.notePlaceholder}
                    className="field-input block w-full scroll-mb-28 resize-y text-[13.5px]"
                  />
                  <div className="mt-1.5 flex items-start justify-between gap-3">
                    <p
                      id="zen-note-hint"
                      className="m-0 min-w-0 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
                    >
                      {copy.noteHint}
                    </p>
                    <button
                      type="button"
                      data-testid="zen-note-fold"
                      onClick={() => {
                        leaveNote();
                        setNoteFolded(true);
                      }}
                      className="btn-ghost touch-only shrink-0"
                    >
                      <CaretUp size={14} aria-hidden="true" />
                      {t(locale, "settings.fold.collapse")}
                    </button>
                  </div>
                </>
              ) : (
                <div className="-mx-2 flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={openNote}
                    aria-keyshortcuts="N"
                    className="btn-ghost h-9 max-w-full"
                    style={{ padding: "0 8px", fontSize: 12.5 }}
                  >
                    <NotePencil size={15} aria-hidden="true" className="shrink-0" />
                    {draft.trim() ? (
                      <>
                        <span className="shrink-0">{copy.noteLabel}</span>{" "}
                        <span className="min-w-0 truncate text-[var(--ink-muted)]">{draft}</span>
                      </>
                    ) : (
                      copy.addNote
                    )}
                    <Key>N</Key>
                  </button>
                  <button
                    type="button"
                    onClick={openGithub}
                    aria-keyshortcuts="O"
                    className="btn-ghost h-9"
                    style={{ padding: "0 8px", fontSize: 12.5 }}
                  >
                    <GithubLogo size={15} aria-hidden="true" />
                    {copy.openGithub}
                    <Key>O</Key>
                  </button>
                </div>
              )}
            </div>
          </article>
        ) : (
          <div
            data-testid="zen-complete"
            className="modal-enter mx-auto my-auto flex w-full max-w-md shrink-0 flex-col items-center text-center"
          >
            <span
              aria-hidden="true"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--starlight-soft)] text-[var(--starlight-ink)]"
            >
              <Check size={22} weight="bold" />
            </span>
            <h3 className="m-0 mt-5 text-[24px] font-semibold leading-[1.3] tracking-[-0.02em]">
              {remaining > 0 ? copy.batchTitle : copy.clearTitle}
            </h3>
            <p className="m-0 mt-2 text-pretty text-[14.5px] leading-[1.7] text-[var(--ink-secondary)]">
              {remaining > 0 ? copy.batchBody(remaining) : copy.clearBody}
            </p>
            <dl className="m-0 mt-7 flex gap-12">
              {(
                [
                  ["zen-kept", copy.kept, kept],
                  ["zen-skipped", copy.skipped, handled - kept],
                ] as const
              ).map(([id, label, count]) => (
                <div key={id} className="flex flex-col-reverse gap-0.5">
                  <dt className="text-[12.5px] text-[var(--ink-muted)]">{label}</dt>
                  <dd
                    data-testid={id}
                    className="tabular m-0 text-[28px] font-semibold leading-[1.2] tracking-[-0.02em]"
                  >
                    {count}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="mt-8 flex flex-wrap justify-center gap-2">
              {remaining > 0 && (
                <button
                  type="button"
                  onClick={continueWithNext}
                  className="btn-secondary h-10"
                  style={{ padding: "0 16px" }}
                >
                  {copy.nextBatch(Math.min(remaining, ZEN_BATCH_SIZE))}
                </button>
              )}
              <button
                ref={backRef}
                type="button"
                onClick={close}
                className="btn-primary h-10"
                style={{ padding: "0 16px" }}
              >
                {copy.back}
              </button>
            </div>
          </div>
        )}
      </div>

      <footer className="shrink-0 border-0 border-t border-solid border-[var(--divider)] pb-[env(safe-area-inset-bottom)]">
        <div
          role="toolbar"
          aria-label={copy.actions}
          className="mx-auto flex h-16 w-full max-w-2xl items-center gap-1 px-3 sm:px-0"
        >
          {iconButton(
            copy.previous,
            "K",
            "ArrowLeft K",
            <ArrowLeft size={16} aria-hidden="true" />,
            () => move(-1),
            done || index === 0,
          )}
          {iconButton(
            copy.next,
            "J",
            "ArrowRight J",
            <ArrowRight size={16} aria-hidden="true" />,
            () => move(1),
            done || index >= batch.length - 1,
          )}
          {iconButton(
            copy.undo,
            "Z",
            "Z",
            <ArrowCounterClockwise size={16} aria-hidden="true" />,
            undo,
            !history.some((repo) => decisions[repo]),
          )}
          {!done && (
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => decide("skip")}
                aria-keyshortcuts="X"
                className="btn-secondary h-10"
                style={{ padding: "0 14px" }}
              >
                <X size={15} aria-hidden="true" />
                {t(locale, "explore.skip")}
                <Key>X</Key>
              </button>
              <button
                type="button"
                onClick={() => decide("keep")}
                aria-keyshortcuts="S"
                className="btn-primary h-10"
                style={{ padding: "0 14px" }}
              >
                <BookmarkSimple size={15} aria-hidden="true" />
                {t(locale, "explore.keep")}
                <Key onAccent>S</Key>
              </button>
            </div>
          )}
        </div>
      </footer>
    </div>,
    document.body,
  );
}
