import {
  Component,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowsClockwise,
  BookOpen,
  BookmarkSimple,
  CaretDown,
  CaretUp,
  Check,
  Copy,
  GithubLogo,
  ImageSquare,
  NotePencil,
  Plus,
  Star,
  TrendUp,
  X,
} from "@phosphor-icons/react";
import { assessLicense, describeTriageFallback } from "@asterism/core";
import type {
  AgentTraceStep,
  Decision,
  DecisionKind,
  Repo,
  RepoKind,
  SkipReasonCode,
  StarEvent,
  StarHistoryMap,
  StarHistoryPoint,
  SupportedLocale,
  Tastemaker,
  TriageBrief,
} from "@asterism/core";
import {
  isTopmostDialog,
  useDialogFocus,
  type ReturnFocusContext,
} from "../hooks/useDialogFocus";
import { PHONE_LAYOUT, useMediaQuery } from "../hooks/useMediaQuery";
import { createTranslator, t, type MessageKey } from "../i18n";
import type { CuratorPreviewLookup } from "../lib/curatorPreview";
import { formatRelativeTime, formatStars, languageColor } from "../lib/format";
import { lazyView } from "../lib/lazyView";
import { ghostExit } from "../lib/motion";
import { formatDecisionReason } from "../lib/skipReasons";
import type { StarSyncStatus } from "../store/githubStarSync";
import { isBlankRepo } from "../store/quickCapture";
import { StarSyncIndicator } from "../views/explore/RepoMeta";
import { ResonanceTimeline } from "../views/explore/ResonanceTrack";
import { formatRepoShareMarkdown } from "../views/explore/shareCard";
import { CompareDialog } from "../views/library/CompareDialog";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { EditorialText } from "./EditorialText";
import { LicenseBadge } from "./LicenseBadge";
import {
  currentNoteDraftSession,
  readDrawerNoteDraft,
  useNoteDraftSession,
  writeDrawerNoteDraft,
} from "../store/noteDrafts";
import { decisionNoteConflicts, type DecisionNoteEdit } from "../store/stateTransitions";
import { LIBRARY_MOBILE_COPY } from "../views/library/mobileStrings";
import { NoteConflict } from "./NoteConflict";
import { NoteTemplateButton } from "./NoteTemplateButton";
import { ReadmePreview } from "./ReadmePreview";
import { CuratorPreviewTrigger } from "./CuratorPreviewTrigger";
import { DrawerSectionPlaceholder } from "./DrawerSectionHeader";
import { DRAWER_NAV_COPY, DrawerSectionNav, type DrawerGroupId } from "./DrawerSectionNav";
import { SimilarStarredList } from "./SimilarStarredList";
import { StarSparkline } from "./StarSparkline";
import "../views/explore/explore.css";
import "./triageDrawer.css";

/** `React.lazy`, so the card generator is only fetched once somebody opens it. */
const ShareCardDialog = lazyView(() =>
  import("./ShareCardDialog").then((m) => m.ShareCardDialog),
);

const RepoVelocityCard = lazyView(() =>
  import("./RepoVelocityCard").then((m) => m.RepoVelocityCard),
);

const RepoVitalitySection = lazyView(() =>
  import("./RepoVitalitySection").then((m) => m.RepoVitalitySection),
);

const SupplyChainPostureSection = lazyView(() =>
  import("./SupplyChainPostureSection").then((m) => m.SupplyChainPostureSection),
);

const DecisionScorecardSection = lazyView(() =>
  import("./DecisionScorecardSection").then((m) => m.DecisionScorecardSection),
);

const DecisionRevisitSection = lazyView(() =>
  import("./DecisionRevisitSection").then((m) => m.DecisionRevisitSection),
);

const ContributionBlueprintSection = lazyView(() =>
  import("./ContributionBlueprintSection").then((m) => m.ContributionBlueprintSection),
);

const StackManifestSection = lazyView(() =>
  import("./StackManifestSection").then((m) => m.StackManifestSection),
);

const ReleaseNotesSection = lazyView(() =>
  import("./ReleaseNotesSection").then((m) => m.ReleaseNotesSection),
);

/** Repeats the dialog's title; the rest of its copy loads with the dialog. */
const SHARE_CARD_LABELS: Record<SupportedLocale, string> = {
  "zh-TW": "視覺分享卡",
  "zh-CN": "视觉分享卡",
  en: "Visual share card",
  ja: "ビジュアル共有カード",
  ko: "비주얼 공유 카드",
};

interface TriageDrawerProps {
  repo: Repo | null;
  brief: TriageBrief | null;
  starredBy: Array<{ login: string; starredAt: string }>;
  decision?: Decision;
  loading: boolean;
  llmEnabled: boolean;
  locale: SupportedLocale;
  onClose: () => void;
  onRefresh: () => void;
  onDecide: (decision: DecisionKind, reason?: string, reasonCode?: SkipReasonCode) => void;
  onUndo: () => void;
  /**
   * Move to the previous (-1) / next (+1) repo of the list the drawer was opened from.
   * When omitted (e.g. opened from the library) the J/K shortcuts and buttons are hidden.
   */
  onNavigate?: (delta: -1 | 1) => void;
  /**
   * Saves the changed fields of an existing decision (the store's `editDecisionNote`). Returns
   * false when one was changed elsewhere meanwhile. Without it, note and tags are read-only.
   */
  onUpdateNote?: (repo: string, edit: DecisionNoteEdit) => boolean | void;
  /** Followed people: supplies names and avatar addresses for the star sources. */
  tastemakers?: readonly Tastemaker[];
  /** With it, every curator opens a preview card instead of being a plain GitHub link. */
  getCuratorPreview?: CuratorPreviewLookup;
  /** The card's "only this curator" action; the caller closes the drawer. */
  onFilterByCurator?: (login: string) => void;
  /** Every known repo (`state.repos`). Without it the similar tools section is hidden. */
  repos?: Record<string, Repo>;
  /** `repoKey` of each starred or kept repo; limits the similar tools section to them. */
  libraryRepos?: ReadonlySet<string>;
  /** One-line summaries in the reader's language, used by the similar tools section. */
  summaries?: Record<string, string>;
  /** Shows another repo in the drawer. Without it similar tools link to GitHub. */
  onOpenRepo?: (repo: Repo) => void;
  /** GitHub star sync record per repo; shown once this repo is kept. */
  starSyncStatus?: Record<string, StarSyncStatus>;
  onRetryStarSync?: (repoFullName: string) => void;
  /** All star events: they fill the "curators" row when two repos are compared. */
  events?: readonly StarEvent[];
  /** Recorded daily star counts (`state.starHistory`); drawn once a repo has enough of them. */
  starHistory?: StarHistoryMap;
  /** Reads a README on demand over the GitHub connection; without it the preview stays local. */
  onLoadReadme?: (repoFullName: string) => Promise<string | null>;
  /** Controlled focus-reading mode. Omit to let the drawer keep its own state. */
  focusReading?: boolean;
  onFocusReadingChange?: (next: boolean) => void;
}

const NO_EVENTS: readonly StarEvent[] = [];
const NO_PEOPLE: readonly Tastemaker[] = [];

/**
 * Calls `onExit` when `open` turns false, while the old DOM is still in place. Function
 * components have no such moment, and closing has several causes (Esc, backdrop, last decision).
 */
class ExitWatcher extends Component<{ open: boolean; onExit: () => void; children?: ReactNode }> {
  getSnapshotBeforeUpdate(previous: { open: boolean }): null {
    if (previous.open && !this.props.open) this.props.onExit();
    return null;
  }

  componentDidUpdate(): void {}

  render(): ReactNode {
    return this.props.children ?? null;
  }
}

const REPO_KIND_KEYS: Record<RepoKind, MessageKey> = {
  software: "drawer.repoKind.software",
  "manifesto-or-license": "drawer.repoKind.manifesto",
  "curated-resource": "drawer.repoKind.curated",
  "research-or-benchmark": "drawer.repoKind.research",
  "template-or-config": "drawer.repoKind.template",
};

const SKIP_REASON_KEYS: MessageKey[] = [
  "drawer.skipReason.duplicate",
  "drawer.skipReason.stack",
  "drawer.skipReason.heavy",
  "drawer.skipReason.notNeeded",
];

// The stored reason is a code, not a localized string. This order must stay in
// sync with SKIP_REASON_KEYS (and with SKIP_REASON_CODES in core).
const SKIP_REASON_CODES: SkipReasonCode[] = [
  "duplicate",
  "stack",
  "heavy",
  "notNeeded",
];

const VERDICT_META: Record<
  TriageBrief["verdict"],
  { labelKey: MessageKey; dotColor: string }
> = {
  strong_fit: {
    labelKey: "drawer.verdict.strong_fit",
    dotColor: "var(--status-ok)",
  },
  worth_checking: {
    labelKey: "drawer.verdict.worth_checking",
    dotColor: "var(--ink-secondary)",
  },
  caution: {
    labelKey: "drawer.verdict.caution",
    dotColor: "var(--status-warn)",
  },
};

const CJK_PAREN_LOCALES: ReadonlySet<SupportedLocale> = new Set(["zh-TW", "zh-CN", "ja"]);

/** Full-width brackets only inside CJK UI; Latin / Hangul text gets a spaced ASCII pair. */
function parenthesize(locale: SupportedLocale, text: string): string {
  return CJK_PAREN_LOCALES.has(locale) ? `（${text}）` : ` (${text})`;
}

/** Localized skip/keep reason, wrapped in the locale's parenthesis style. */
function formatReasonBadge(locale: SupportedLocale, decision: Decision | undefined): string {
  const label = formatDecisionReason(locale, decision);
  return label ? parenthesize(locale, label) : "";
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

function previewInput(input: AgentTraceStep["input"]): string {
  if (!input || Object.keys(input).length === 0) return "";
  try {
    const text = JSON.stringify(input);
    return text.length > 140 ? `${text.slice(0, 139)}…` : text;
  } catch {
    return "";
  }
}

function SkeletonBlock({ lines }: { lines: number[] }) {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      {lines.map((width, i) => (
        <div key={i} className="skeleton-line" style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}

function Kbd({ children, onAccent = false }: { children: string; onAccent?: boolean }) {
  return (
    <kbd aria-hidden="true" className={onAccent ? "kbd-key kbd-on-accent" : "kbd-key"}>
      {children}
    </kbd>
  );
}

/** Read by the toast in App, which has to stay clear of the footer's buttons. */
const FOOTER_HEIGHT_PROPERTY = "--drawer-footer-height";

const NAV_BUTTON_STYLE = { padding: "0 7px", gap: 5 } as const;

const ICON_BUTTON_CLASS =
  "btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10";

/** How many highlights show before the reader asks for the rest. */
const HIGHLIGHT_LIMIT = 4;

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="drawer-group-heading">
      {children}
    </h3>
  );
}

/** One stop of the section index. With `card`, its sections fold and share a single surface. */
function DrawerGroup({
  id,
  locale,
  card = false,
  children,
}: {
  id: DrawerGroupId;
  locale: SupportedLocale;
  card?: boolean;
  children: ReactNode;
}) {
  const label = (DRAWER_NAV_COPY[locale] ?? DRAWER_NAV_COPY.en)[id];
  return (
    <section
      data-drawer-group={id}
      aria-label={label}
      tabIndex={-1}
      className={card ? "drawer-group" : "drawer-group flex flex-col gap-8"}
    >
      {card ? (
        <>
          {/* The name of the region says the same */}
          <p
            aria-hidden="true"
            className="drawer-group-heading"
          >
            {label}
          </p>
          <div className="card-surface drawer-group-card">{children}</div>
        </>
      ) : (
        children
      )}
    </section>
  );
}

function SubHeading({ children }: { children: ReactNode }) {
  return (
    <h4 className="m-0 mb-1 text-[12.5px] font-medium leading-[1.4] text-[var(--ink-secondary)]">
      {children}
    </h4>
  );
}

/** One list style for every bulleted section of the brief. */
function BulletList({ items }: { items: string[] }) {
  return (
    <ul
      className="m-0 list-none space-y-2 p-0 text-[14.5px] leading-[1.75]"
      style={{ color: "var(--ink-secondary)" }}
    >
      {items.map((item, index) => (
        <li key={index} className="grid grid-cols-[14px_1fr]">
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
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  pressed,
  title,
  keyshortcuts,
  testId,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  title?: string;
  keyshortcuts?: string;
  testId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${ICON_BUTTON_CLASS}${className ? ` ${className}` : ""}`}
      style={{ padding: 0 }}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={keyshortcuts}
      data-testid={testId}
      title={title ?? label}
    >
      {children}
    </button>
  );
}

interface ListPosition {
  index: number;
  total: number;
}

/** Position of the repo in the list behind the drawer (Explore rows expose it to AT). */
function readListPosition(repoName: string | null): ListPosition | null {
  const row = repoName ? findReturnRow(repoName) : null;
  const index = Number(row?.getAttribute("aria-posinset"));
  const total = Number(row?.getAttribute("aria-setsize"));
  return index > 0 && total > 0 ? { index, total } : null;
}

/** Lists that can open the drawer: Explore rows and Library saved items. */
const DRAWER_RETURN_ROW_SELECTOR =
  '[data-testid="repo-row"], [data-testid="library-saved-item"]';

function findReturnRow(repoName: string): HTMLElement | null {
  const rows = document.querySelectorAll<HTMLElement>(DRAWER_RETURN_ROW_SELECTOR);
  for (const row of rows) {
    if (row.dataset.repo === repoName) return row;
  }
  return null;
}

function returnRowsIn(parent: HTMLElement): HTMLElement[] {
  return Array.from(parent.children).filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && child.matches(DRAWER_RETURN_ROW_SELECTOR),
  );
}

/** The primary control in a row that opens the triage drawer. */
function rowOpenControl(row: HTMLElement): HTMLElement | null {
  return (
    row.querySelector<HTMLElement>("[data-row-open]") ??
    row.querySelector<HTMLElement>("button:not([disabled]), a[href]")
  );
}

function focusableListContainer(start: HTMLElement | null): HTMLElement | null {
  let el = start;
  while (el && el !== document.body && el !== document.documentElement) {
    const tabindex = el.getAttribute("tabindex");
    if (tabindex !== null) {
      if (Number(tabindex) >= 0) return el;
    } else if (
      el.matches("a[href], button, input, select, textarea, summary") ||
      el.isContentEditable
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

/** The note grows with its text up to here and scrolls from then on. */
const NOTE_MAX_ROWS = 14;

/** Why a typed tag was not added. It stays in the field. */
const TAG_NOTICE: Record<SupportedLocale, { repeated: string; composing: string }> = {
  "zh-TW": { repeated: "已經有這個標籤。", composing: "請確認文字，再按一次「新增標籤」。" },
  "zh-CN": { repeated: "已经有这个标签。", composing: "请确认文字，再点一次“添加标签”。" },
  en: { repeated: "This tag is already there.", composing: "Check the word, then tap Add tag again." },
  ja: { repeated: "このタグはすでにあります。", composing: "入力を確認して、もう一度「タグを追加」を押してください。" },
  ko: { repeated: "이미 있는 태그입니다.", composing: "입력한 내용을 확인하고 ‘태그 추가’를 다시 누르세요." },
};

/** Two taps closer than this are one action. */
const DOUBLE_TAP_MS = 500;

interface DrawerNoteDraft {
  edit: NonNullable<DecisionNoteEdit["note"]>;
  /** Only an explicit choice settles a conflict, even if sync returns to the original value. */
  needsChoice: boolean;
}

/**
 * Note and tags of a decided repo. The note is saved on blur and on unmount
 * (J / K, Esc), so leaving the drawer never drops typed text. Only a field that was changed here
 * is saved, and never over a newer value: then the reader chooses, now or at the next opening.
 */
function NoteEditor({
  locale,
  decision,
  onSave,
  noteRef,
  tagRef,
}: {
  locale: SupportedLocale;
  decision: Decision;
  onSave: (repo: string, edit: DecisionNoteEdit) => boolean | void;
  noteRef: RefObject<HTMLTextAreaElement | null>;
  tagRef: RefObject<HTMLInputElement | null>;
}) {
  const saved = decision.note ?? "";
  const copy = LIBRARY_MOBILE_COPY[locale];
  const session = useNoteDraftSession();
  const [draft, setDraft] = useState<DrawerNoteDraft | undefined>(() => {
    const edit = readDrawerNoteDraft(session, decision.repo);
    return edit && { edit, needsChoice: true };
  });
  const note = draft?.edit.to ?? saved;
  const [tagDraft, setTagDraft] = useState("");
  const [tagNotice, setTagNotice] = useState<"repeated" | "composing" | null>(null);
  const composingTag = useRef(false);
  /** The press on the button began in the middle of a word. */
  const pressCutWord = useRef(false);
  const cutWordAt = useRef(-Infinity);
  const tagNoticeId = useId();
  const tags = decision.tags ?? [];
  /** Where to continue typing once a template is in the field. */
  const [caret, setCaret] = useState<number | null>(null);
  const latest = useRef({ draft, session, onSave });
  useLayoutEffect(() => {
    latest.current = { draft, session, onSave };
  }, [draft, session, onSave]);

  const changeNote = (to: string) => {
    if (session !== currentNoteDraftSession()) return;
    const from = draft?.edit.from ?? saved;
    const needsChoice = draft?.needsChoice ?? false;
    setDraft(!needsChoice && to === from && from === saved ? undefined : { edit: { from, to }, needsChoice });
  };

  // The data or the account was replaced: what was typed belongs to the one before.
  const [draftSession, setDraftSession] = useState(session);
  if (draftSession !== session) {
    setDraftSession(session);
    setDraft(undefined);
    setTagDraft("");
    setTagNotice(null);
  } else if (draft && !draft.needsChoice && decisionNoteConflicts({ note: draft.edit }, { note: saved, tags }).note) {
    setDraft({ ...draft, needsChoice: true });
  }

  const commitNote = (closing: boolean) => {
    const current = latest.current;
    if (!current.draft || current.session !== currentNoteDraftSession()) return;
    const { edit, needsChoice } = current.draft;
    if (needsChoice || current.onSave(decision.repo, { note: edit }) === false) {
      if (closing) writeDrawerNoteDraft(current.session, decision.repo, edit);
      else if (!needsChoice) {
        const rejected = { edit, needsChoice: true };
        latest.current = { ...current, draft: rejected };
        setDraft(rejected);
      }
      return;
    }
    writeDrawerNoteDraft(current.session, decision.repo, undefined);
    latest.current = { ...current, draft: undefined };
    setDraft(undefined);
  };
  /**
   * Leaving the field or the form can be part of a React commit, in which the store cannot answer
   * and an import has not ended the session of its old data yet. Right after it, both are settled.
   */
  const commitSoon = (closing: boolean) => queueMicrotask(() => commitNote(closing));

  useEffect(() => () => commitSoon(true), []);

  // Runs after the picker gave the focus back. The caret is set first, so the field scrolls to it.
  useEffect(() => {
    if (caret === null) return;
    noteRef.current?.setSelectionRange(caret, caret);
    noteRef.current?.focus();
    setCaret(null);
  }, [caret, noteRef]);

  const addTag = () => {
    if (session !== currentNoteDraftSession()) return;
    const tag = tagDraft.trim();
    if (!tag) return;
    if (tags.includes(tag)) return setTagNotice("repeated");
    if (onSave(decision.repo, { tags: { from: tags, to: [...tags, tag] } }) === false) return;
    setTagDraft("");
    setTagNotice(null);
  };

  /**
   * A press takes the focus, which ends the composition before the click: the field then holds
   * text that nobody chose, such as bare phonetic signs. That tap only ends the word.
   *
   * A press may also end without a click. The next tap starts with a press of its own, but a key
   * or an assistive tool does not (`detail` is 0): what an earlier press left is not about them.
   */
  const activateAddTag = (ev: ReactMouseEvent) => {
    const now = performance.now();
    const tapped = ev.detail > 0;
    if (composingTag.current || (tapped && pressCutWord.current)) {
      cutWordAt.current = now;
      setTagNotice("composing");
    } else if (!tapped || now - cutWordAt.current >= DOUBLE_TAP_MS) addTag();
    pressCutWord.current = false;
    tagRef.current?.focus();
  };

  return (
    <div className="space-y-2">
      <textarea
        ref={noteRef}
        value={note}
        rows={Math.min(NOTE_MAX_ROWS, Math.max(3, note.split("\n").length))}
        onChange={(ev) => changeNote(ev.target.value)}
        onBlur={() => commitSoon(false)}
        aria-label={t(locale, "drawer.notes.noteAria")}
        aria-keyshortcuts="N"
        placeholder={t(locale, "drawer.notes.placeholder")}
        className="field-input block resize-y text-[13.5px]"
      />
      {draft?.needsChoice && (
        <NoteConflict
          copy={copy}
          message={copy.noteChanged}
          saved={saved}
          onKeepMine={() => {
            if (session !== currentNoteDraftSession()) return;
            setDraft({ edit: { from: saved, to: note }, needsChoice: false });
            noteRef.current?.focus();
          }}
          onUseNewer={() => {
            if (session !== currentNoteDraftSession()) return;
            writeDrawerNoteDraft(session, decision.repo, undefined);
            setDraft(undefined);
            noteRef.current?.focus();
          }}
        />
      )}
      <NoteTemplateButton
        locale={locale}
        note={note}
        onApply={(next, at) => {
          changeNote(next);
          setCaret(at);
        }}
      />
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => {
                if (session !== currentNoteDraftSession()) return;
                onSave(decision.repo, {
                  tags: { from: tags, to: tags.filter((other) => other !== tag) },
                });
              }}
              aria-label={t(locale, "drawer.tags.remove", { tag })}
              className="btn-secondary max-w-full px-2 py-0.5 text-[11.5px]"
            >
              {/* A long tag wraps. The margin keeps the height of a single line as it was. */}
              <span className="-my-[0.15em] min-w-0 whitespace-normal text-left leading-[1.3] [overflow-wrap:anywhere]">
                #{tag}
              </span>
              <X size={10} className="shrink-0" />
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <input
          ref={tagRef}
          value={tagDraft}
          onChange={(ev) => {
            setTagDraft(ev.target.value);
            setTagNotice(null);
            cutWordAt.current = -Infinity;
          }}
          onCompositionStart={() => {
            composingTag.current = true;
          }}
          onCompositionEnd={() => {
            composingTag.current = false;
          }}
          onKeyDown={(ev) => {
            // Enter that only confirms an IME candidate must not add a tag. Safari ends the
            // composition before that key, which then only has the key code of an input method.
            if (ev.key !== "Enter" || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
            ev.preventDefault();
            addTag();
          }}
          aria-label={t(locale, "drawer.tags.aria")}
          aria-keyshortcuts="T"
          aria-invalid={tagNotice === "repeated" ? true : undefined}
          aria-describedby={tagNotice ? tagNoticeId : undefined}
          placeholder={t(locale, "drawer.tags.placeholder")}
          enterKeyHint="done"
          className="field-input block min-w-0 flex-1 text-[13px]"
        />
        <button
          type="button"
          onPointerDown={() => {
            pressCutWord.current = composingTag.current;
          }}
          onPointerCancel={() => {
            pressCutWord.current = false;
          }}
          onClick={activateAddTag}
          className="btn-secondary touch-only shrink-0"
        >
          <Plus size={14} aria-hidden="true" />
          {t(locale, "drawer.tags.aria")}
        </button>
      </div>
      <p
        id={tagNoticeId}
        role="status"
        className={`m-0 text-[12px] empty:hidden ${
          tagNotice === "repeated" ? "text-[var(--status-danger)]" : "text-[var(--ink-muted)]"
        }`}
      >
        {tagNotice && TAG_NOTICE[locale][tagNotice]}
      </p>
    </div>
  );
}

/** The tier of a known license. An absent one may just not be fetched yet, so nothing is claimed. */
function RepoLicense({ locale, license }: { locale: SupportedLocale; license?: string }) {
  if (!license) return null;
  const { tier, normalizedSpdx } = assessLicense(license, locale);
  return (
    <LicenseBadge
      locale={locale}
      tier={tier}
      license={normalizedSpdx === "UNKNOWN" ? license : normalizedSpdx}
    />
  );
}

/** Growth from recorded days only, once there are two of them. */
function RepoVelocity({
  locale,
  points,
}: {
  locale: SupportedLocale;
  points: readonly StarHistoryPoint[] | undefined;
}) {
  const snapshots = useMemo(() => {
    // A clock that ran ahead may have left days that have not come yet.
    const today = new Date().toISOString().slice(0, 10);
    return (points ?? []).filter(({ d }) => d <= today).map(({ d, s }) => ({ date: d, stars: s }));
  }, [points]);
  if (snapshots.length < 2) return null;
  return (
    <AppErrorBoundary locale={locale}>
      <Suspense fallback={<div aria-hidden="true" className="min-h-[320px]" />}>
        <RepoVelocityCard snapshots={snapshots} locale={locale} />
      </Suspense>
    </AppErrorBoundary>
  );
}

export function TriageDrawer({
  repo,
  brief,
  starredBy,
  decision,
  loading,
  llmEnabled,
  locale,
  onClose,
  onRefresh,
  onDecide,
  onUndo,
  onNavigate,
  onUpdateNote,
  tastemakers,
  getCuratorPreview,
  onFilterByCurator,
  repos,
  libraryRepos,
  summaries,
  onOpenRepo,
  starSyncStatus,
  onRetryStarSync,
  events = NO_EVENTS,
  starHistory,
  onLoadReadme,
  focusReading,
  onFocusReadingChange,
}: TriageDrawerProps) {
  const [showSkipMenu, setShowSkipMenu] = useState(false);
  // Uncontrolled fallback for callers that do not own the reading preference.
  const [localFocusReading, setLocalFocusReading] = useState(false);
  const readingMode = focusReading ?? localFocusReading;
  const setReadingMode = (next: boolean) => {
    if (focusReading === undefined) setLocalFocusReading(next);
    onFocusReadingChange?.(next);
  };
  const toggleReadingMode = () => setReadingMode(!readingMode);
  // Keyed by repo so a remark typed for one repo can never be saved on another.
  const [remark, setRemark] = useState({ repo: "", text: "" });
  const [remarkOpen, setRemarkOpen] = useState(false);
  const [showAllHighlights, setShowAllHighlights] = useState(false);
  const [position, setPosition] = useState<ListPosition | null>(null);
  const [copyState, setCopyState] = useState<{ repo: string; ok: boolean } | null>(null);
  /** The repos walked through by way of "similar tools", and the one that walk leads to. */
  const [trail, setTrail] = useState<{ at: string; from: Repo[] } | null>(null);
  const [comparing, setComparing] = useState<Repo | null>(null);
  const [sharing, setSharing] = useState(false);
  const [titleGone, setTitleGone] = useState(false);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const tagRef = useRef<HTMLInputElement | null>(null);
  const remarkRef = useRef<HTMLInputElement | null>(null);
  const skipMenuRef = useRef<HTMLDivElement | null>(null);
  const skipReasonsRef = useRef<HTMLButtonElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const footerBarRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const activeRepoRef = useRef<string | null>(null);
  const anchorParentRef = useRef<HTMLElement | null>(null);
  const anchorIndexRef = useRef(-1);
  const previousRepoRef = useRef<string | null>(null);
  const repoName = repo?.fullName ?? null;
  const phone = useMediaQuery(PHONE_LAYOUT);

  // Remember where the active repo's row sat so that, if a decision removes it,
  // focus can land on the row that slides into its place (or the one before).
  useEffect(() => {
    const switched = previousRepoRef.current !== null;
    previousRepoRef.current = repoName;
    if (!repoName) return;
    activeRepoRef.current = repoName;
    const row = findReturnRow(repoName);
    if (!row) {
      // A similar tool outside the list: closing still returns to the row we came from.
      if (switched && anchorParentRef.current?.isConnected) return;
      anchorParentRef.current = null;
      anchorIndexRef.current = -1;
      return;
    }
    const parent = row.parentElement;
    anchorParentRef.current = parent;
    anchorIndexRef.current = parent ? returnRowsIn(parent).indexOf(row) : -1;
  }, [repoName]);

  const resolveReturnFocus = ({
    previouslyFocused,
  }: ReturnFocusContext): HTMLElement | null => {
    const activeRepo = activeRepoRef.current;
    if (!activeRepo) return null;

    // If focus was on a control inside the active repo's row, restore it.
    if (
      previouslyFocused &&
      document.contains(previouslyFocused) &&
      !previouslyFocused.closest("[inert]")
    ) {
      const owningRow = previouslyFocused.closest<HTMLElement>(DRAWER_RETURN_ROW_SELECTOR);
      if (owningRow?.dataset.repo === activeRepo) return previouslyFocused;
    }

    const row = findReturnRow(activeRepo);
    if (row) {
      return rowOpenControl(row) ?? focusableListContainer(row.parentElement) ?? row;
    }

    // The trigger row is gone (e.g. decided): use the neighbouring row, then
    // the list container. Never leave focus on <body>/<main> if a row exists.
    const parent = anchorParentRef.current;
    const rows =
      parent && parent.isConnected
        ? returnRowsIn(parent)
        : Array.from(document.querySelectorAll<HTMLElement>(DRAWER_RETURN_ROW_SELECTOR));
    if (rows.length > 0) {
      const requested = anchorIndexRef.current;
      const index = requested < 0 ? 0 : Math.min(requested, rows.length - 1);
      const neighbour = rows[index] ?? rows[rows.length - 1];
      return (
        rowOpenControl(neighbour) ??
        focusableListContainer(neighbour.parentElement) ??
        neighbour
      );
    }

    return focusableListContainer(parent && parent.isConnected ? parent : null);
  };

  const panelRef = useDialogFocus<HTMLDivElement>(Boolean(repo), {
    onClose,
    getReturnFocus: resolveReturnFocus,
  });

  const playExit = () => {
    ghostExit(backdropRef.current, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
    ghostExit(
      panelRef.current,
      [
        { opacity: 1, transform: "translateX(0)" },
        { opacity: 0, transform: "translateX(32px)" },
      ],
      { duration: 160 },
    );
  };

  const tr = useMemo(() => createTranslator(locale), [locale]);

  // Once the title has scrolled under the header, the header names the repo.
  useEffect(() => {
    setTitleGone(false);
    const title = titleRef.current;
    if (!title || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => setTitleGone(!entries[entries.length - 1].isIntersecting),
      { root: panelRef.current, rootMargin: "-96px 0px 0px 0px" },
    );
    observer.observe(title);
    return () => observer.disconnect();
  }, [repoName, panelRef]);

  const remarkText = remark.repo === repoName ? remark.text : "";

  // A drawer that closes comes back at the standard width; the reader's mode is per visit.
  useEffect(() => {
    if (repo) return;
    setLocalFocusReading(false);
  }, [repo]);

  const keep = () => {
    const reason = remarkText.trim();
    if (reason) onDecide("keep", reason);
    else onDecide("keep");
    setRemark({ repo: "", text: "" });
  };

  useEffect(() => {
    setShowSkipMenu(false);
    setRemark({ repo: "", text: "" });
    setRemarkOpen(false);
    setShowAllHighlights(false);
    setComparing(null);
    setSharing(false);
    // Any other way of changing repos (J / K, a decision, closing) ends the walk.
    setTrail((prev) => (prev?.at === repoName ? prev : null));
  }, [repoName]);

  // Read after every commit: a decision reorders the list without changing this repo.
  useLayoutEffect(() => {
    const next = readListPosition(repoName);
    setPosition((prev) =>
      prev?.index === next?.index && prev?.total === next?.total ? prev : next,
    );
  });

  // The toast sits above the footer, which grows while the remark field is open.
  const isOpen = Boolean(repo);
  useLayoutEffect(() => {
    const footer = footerRef.current;
    if (!isOpen || !footer || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty(FOOTER_HEIGHT_PROPERTY, `${footer.offsetHeight}px`);
    });
    observer.observe(footer);
    return () => {
      observer.disconnect();
      root.style.removeProperty(FOOTER_HEIGHT_PROPERTY);
    };
  }, [isOpen]);

  // The remark field mounts on demand (button or N) and takes the focus as it appears.
  useEffect(() => {
    if (remarkOpen) remarkRef.current?.focus();
  }, [remarkOpen]);

  useEffect(() => {
    if (!showSkipMenu) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (!skipMenuRef.current?.contains(ev.target as Node)) setShowSkipMenu(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [showSkipMenu]);

  useEffect(() => {
    if (!copyState) return;
    const timer = window.setTimeout(() => setCopyState(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  // New repo (J/K or auto-advance): start at the top and keep focus inside the dialog.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !repoName) return;
    panel.scrollTo({ top: 0 });
    if (!panel.contains(document.activeElement) || document.activeElement === document.body) {
      panel.focus({ preventScroll: true });
    }
  }, [repoName, panelRef]);

  // Deciding and undoing swap the footer's buttons, which drops the focus of the one just used.
  // The bar takes it and says where the repo stands; a held Enter cannot press the next button.
  const decidedAs = decision?.decision ?? null;
  const shownDecisionRef = useRef({ repo: repoName, decidedAs });
  useEffect(() => {
    const before = shownDecisionRef.current;
    shownDecisionRef.current = { repo: repoName, decidedAs };
    if (!repoName || before.repo !== repoName || before.decidedAs === decidedAs) return;
    if (!isTopmostDialog(panelRef.current)) return;
    const active = document.activeElement;
    if (!active || active === document.body) footerBarRef.current?.focus({ preventScroll: true });
  }, [repoName, decidedAs, panelRef]);

  // Reading progress hairline: measured from the scroll container and written straight to
  // the GPU-composited transform, so scrolling never triggers a React render or a layout pass.
  useEffect(() => {
    const panel = panelRef.current;
    const bar = progressBarRef.current;
    if (!panel || !bar) return;
    const paint = () => {
      const max = panel.scrollHeight - panel.clientHeight;
      const ratio = max > 0 ? Math.min(1, Math.max(0, panel.scrollTop / max)) : 0;
      bar.style.transform = `scaleX(${ratio})`;
    };
    paint();
    panel.addEventListener("scroll", paint, { passive: true });
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(paint);
      observer.observe(panel);
      if (contentRef.current) observer.observe(contentRef.current);
    }
    return () => {
      panel.removeEventListener("scroll", paint);
      observer?.disconnect();
    };
  }, [repoName, panelRef]);

  // Keyboard triage inside the drawer. Capture phase so Esc can close the skip menu first.
  useEffect(() => {
    if (!repoName) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!isTopmostDialog(panelRef.current)) return;
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = ev.key;
      if (key === "Escape") {
        if (showSkipMenu) {
          ev.preventDefault();
          const inside = skipMenuRef.current?.contains(document.activeElement);
          setShowSkipMenu(false);
          if (inside) skipReasonsRef.current?.focus({ preventScroll: true });
        }
        return;
      }
      if (key === "j" || key === "J") {
        if (!onNavigate) return;
        ev.preventDefault();
        onNavigate(1);
        return;
      }
      if (key === "k" || key === "K") {
        if (!onNavigate) return;
        ev.preventDefault();
        onNavigate(-1);
        return;
      }
      if (key === "f" || key === "F") {
        if (ev.repeat) return;
        ev.preventDefault();
        toggleReadingMode();
        return;
      }
      if (key === "n" || key === "N" || key === "t" || key === "T") {
        const isNote = key.toLowerCase() === "n";
        const field = isNote ? (noteRef.current ?? remarkRef.current) : tagRef.current;
        if (!field) {
          if (!isNote || decision) return;
          ev.preventDefault();
          setRemarkOpen(true);
          return;
        }
        ev.preventDefault();
        field.focus();
        return;
      }
      // Decisions never auto-repeat: holding a key must not chew through the list.
      if (ev.repeat || decision) return;

      if (key === "s" || key === "S") {
        ev.preventDefault();
        setShowSkipMenu(false);
        keep();
      } else if (key === "x" || key === "X") {
        ev.preventDefault();
        if (ev.shiftKey) {
          setShowSkipMenu((open) => !open);
        } else {
          setShowSkipMenu(false);
          onDecide("skip");
        }
      } else if (showSkipMenu && /^[1-9]$/.test(key) && Number(key) <= SKIP_REASON_KEYS.length) {
        ev.preventDefault();
        setShowSkipMenu(false);
        onDecide("skip", undefined, SKIP_REASON_CODES[Number(key) - 1]);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    repoName,
    decision,
    locale,
    onDecide,
    onNavigate,
    panelRef,
    showSkipMenu,
    remarkText,
    readingMode,
    onFocusReadingChange,
  ]);

  if (!repo) return <ExitWatcher open={false} onExit={playExit} />;

  const [owner, name] = repo.fullName.split("/", 2);
  const verdictInfo = brief ? VERDICT_META[brief.verdict] : null;
  const copy = {
    agent: t(locale, "drawer.exec.agent"),
    heuristic: t(locale, "drawer.exec.heuristic"),
    heuristicFallback: t(locale, "drawer.exec.heuristicFallback"),
    heuristicNote: t(locale, "drawer.exec.heuristicNote"),
    model: t(locale, "drawer.exec.model"),
    toolCalls: (n: number) =>
      t(locale, n === 1 ? "drawer.exec.toolCall" : "drawer.exec.toolCalls", { count: n }),
    duration: t(locale, "drawer.exec.duration"),
    traceTitle: (n: number) =>
      t(locale, n === 1 ? "drawer.exec.traceStep" : "drawer.exec.traceSteps", { count: n }),
    truncated: t(locale, "drawer.exec.truncated"),
    statusOk: t(locale, "drawer.exec.statusOk"),
    statusError: t(locale, "drawer.exec.statusError"),
    statusSkipped: t(locale, "drawer.exec.statusSkipped"),
    prev: t(locale, "drawer.nav.prev"),
    next: t(locale, "drawer.nav.next"),
    analysisHeading: t(locale, "drawer.exec.analysisHeading"),
  };
  const trace = brief?.trace ?? [];
  const fallbackText = brief ? describeTriageFallback(brief, locale) : "";
  // The heuristic brief also leads its highlights with whyTrending; it has its own card here.
  const highlights = brief?.highlights.filter((h) => h !== brief.whyTrending) ?? [];
  const showInitialSkeleton = loading && !brief;

  const copied = copyState?.repo === repo.fullName ? copyState : null;
  const copyLabel = t(
    locale,
    copied ? (copied.ok ? "share.copied" : "share.failed") : "share.copy",
  );
  const copyShareCard = async () => {
    const markdown = formatRepoShareMarkdown({ repo, starredBy, brief, locale });
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyState({ repo: repo.fullName, ok: true });
    } catch {
      setCopyState({ repo: repo.fullName, ok: false });
    }
  };
  const visibleHighlights = showAllHighlights ? highlights : highlights.slice(0, HIGHLIGHT_LIMIT);
  const hiddenHighlightCount = highlights.length - visibleHighlights.length;
  const refreshLabel = loading
    ? t(locale, "drawer.loading")
    : llmEnabled
      ? t(locale, "drawer.deepAnalyze")
      : t(locale, "drawer.refreshHeuristic");
  // Without a brief (or with only the local fallback) analysing is the obvious next step,
  // so the button keeps its text; afterwards it is a quiet refresh icon.
  const showRefreshText = !brief || (llmEnabled && brief.mode === "heuristic");
  const showOriginalDescription = Boolean(
    repo.description && brief?.oneLiner && brief.oneLiner !== repo.description,
  );
  const hasDetails = Boolean(brief) || repo.topics.length > 0;
  const staleOpacity = loading ? 0.6 : 1;
  const peopleByLogin = new Map(
    (tastemakers ?? []).map((person) => [person.login.toLowerCase(), person]),
  );
  const backTo = trail?.at === repo.fullName ? trail.from[trail.from.length - 1] : undefined;
  const openSimilar =
    onOpenRepo &&
    ((next: Repo) => {
      setTrail({ at: next.fullName, from: [...(backTo ? trail!.from : []), repo] });
      onOpenRepo(next);
    });
  const goBack = () => {
    if (!backTo || !trail) return;
    const from = trail.from.slice(0, -1);
    setTrail(from.length > 0 ? { at: backTo.fullName, from } : null);
    onOpenRepo?.(backTo);
  };
  // For You passes the newest star date for everybody; the events know each person's own.
  const datesByLogin = new Map<string, string>();
  for (const event of events) {
    if (event.repo !== repo.fullName) continue;
    const login = event.login.toLowerCase();
    if (event.starredAt > (datesByLogin.get(login) ?? "")) datesByLogin.set(login, event.starredAt);
  }
  const starSources = starredBy.map((star) => ({
    ...star,
    starredAt: datesByLogin.get(star.login.toLowerCase()) ?? star.starredAt,
  }));
  const hasAnnotations = Boolean(decision?.note?.trim() || decision?.tags?.length);
  const showsContext = Boolean(brief?.libraryComparison) || starredBy.length > 0;
  const showsNotes = Boolean(decision && (onUpdateNote || hasAnnotations));
  // Nothing is known of a repository nobody fetched yet, so there is nothing to grade or plan.
  const fetched = !isBlankRepo(repo);
  const matchesStack = Boolean(repos && libraryRepos && openSimilar);
  const groups = (
    [
      ["overview", true],
      ["context", showsContext || showsNotes || Boolean(repos)],
      ["health", fetched],
      ["decision", true],
      ["practice", fetched || matchesStack],
      ["sources", true],
    ] as const
  ).flatMap(([id, shown]) => (shown ? [id] : []));

  const decidedStatus = decision
    ? `${t(locale, "drawer.decidedStatus", {
        status: t(locale, decision.decision === "keep" ? "drawer.statusKeep" : "drawer.statusSkip"),
      })}${formatReasonBadge(locale, decision)}`
    : "";
  const prevButton = onNavigate && (
    <button
      type="button"
      data-testid="drawer-prev"
      onClick={() => onNavigate(-1)}
      className="btn-ghost shrink-0"
      style={NAV_BUTTON_STYLE}
      aria-label={copy.prev}
      aria-keyshortcuts="K"
      title={`${copy.prev} (K)`}
    >
      {phone ? <ArrowUp size={18} weight="regular" /> : <CaretUp size={15} weight="regular" />}
      <span className="hidden sm:inline">
        <Kbd>K</Kbd>
      </span>
    </button>
  );
  const nextButton = onNavigate && (
    <button
      type="button"
      data-testid="drawer-next"
      onClick={() => onNavigate(1)}
      className={phone ? "btn-secondary shrink-0" : "btn-ghost"}
      style={NAV_BUTTON_STYLE}
      aria-label={copy.next}
      aria-keyshortcuts="J"
      title={`${copy.next} (J)`}
    >
      {phone ? <ArrowDown size={18} weight="regular" /> : <CaretDown size={15} weight="regular" />}
      <span className="hidden sm:inline">
        <Kbd>J</Kbd>
      </span>
    </button>
  );

  return (
    <ExitWatcher open onExit={playExit}>
      <div className="fixed inset-0 z-40 flex justify-end">
        {/* Backdrop: clear on wide screens, so the list beside the drawer stays readable */}
        <div
          ref={backdropRef}
          className="drawer-backdrop triage-backdrop fixed inset-0"
          onClick={onClose}
          aria-hidden="true"
        />

        {/* Reading brief: opaque header and footer, one amber callout, details folded away */}
        <div
          ref={panelRef}
          role="dialog"
          data-testid="triage-drawer"
          data-repo={repo.fullName}
          data-reading-mode={readingMode ? "focus" : "standard"}
          aria-modal="true"
          tabIndex={-1}
          aria-label={t(locale, "drawer.ariaLabel", { repo: repo.fullName })}
          className="drawer-panel triage-panel relative z-10 h-full w-full max-w-[min(560px,92vw)] overflow-y-auto overscroll-contain"
        >
          {/* 2px reading progress hairline; decoration only, painted without reflow */}
          <div
            className="triage-progress"
            data-testid="drawer-reading-progress"
            aria-hidden="true"
          >
            <div
              ref={progressBarRef}
              className="triage-progress-bar"
              data-testid="drawer-reading-progress-bar"
              aria-hidden="true"
            />
          </div>
          <div ref={contentRef} className="flex min-h-full flex-col">
            <div className="drawer-head">
              <div
                data-testid="drawer-header"
                className="flex h-14 items-center justify-between gap-4 px-4 sm:px-6"
              >
                <div
                  className="flex min-w-0 flex-1 items-center gap-3 text-[12px] whitespace-nowrap"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {backTo && (
                    <button
                      type="button"
                      data-testid="drawer-back"
                      onClick={goBack}
                      title={backTo.fullName}
                      className="btn-ghost -ml-2 h-7 min-w-0"
                      style={{ padding: "0 8px", fontSize: 12.5 }}
                    >
                      <ArrowLeft size={14} weight="regular" aria-hidden="true" className="shrink-0" />
                      <span className="truncate">
                        {t(locale, "drawer.nav.back", { repo: backTo.fullName.split("/")[1] })}
                      </span>
                    </button>
                  )}
                  {phone && prevButton && <span className="-ml-2.5 -mr-2 flex">{prevButton}</span>}
                  {position && (
                    <span className="tabular shrink-0">
                      {t(locale, "drawer.nav.position", {
                        index: position.index,
                        total: position.total,
                      })}
                    </span>
                  )}
                  {/* The dialog is already named after the repo, so this stays visual */}
                  <span
                    aria-hidden="true"
                    data-testid="drawer-header-repo"
                    data-shown={titleGone ? "true" : "false"}
                    className="drawer-header-repo min-w-0 truncate text-[13px] font-medium"
                    style={{ color: "var(--ink)" }}
                  >
                    {repo.fullName}
                  </span>
                </div>
                <div className="-mr-1.5 flex shrink-0 items-center gap-1">
                  <a
                    href={repo.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={ICON_BUTTON_CLASS}
                    style={{ padding: 0 }}
                    aria-label={t(locale, "explore.openRepoAria", { repo: repo.fullName })}
                    title={t(locale, "explore.openRepoAria", { repo: repo.fullName })}
                  >
                    <GithubLogo size={16} weight="regular" />
                  </a>
                  <IconButton label={copyLabel} onClick={() => void copyShareCard()}>
                    {copied?.ok ? (
                      <Check size={16} weight="bold" />
                    ) : (
                      <Copy size={16} weight="regular" />
                    )}
                  </IconButton>
                  <span className="sr-only" role="status">
                    {copied ? copyLabel : ""}
                  </span>
                  <IconButton label={SHARE_CARD_LABELS[locale]} onClick={() => setSharing(true)}>
                    <ImageSquare size={16} weight="regular" />
                  </IconButton>
                  <IconButton
                    label={t(locale, "drawer.focusReading.toggle")}
                    onClick={toggleReadingMode}
                    pressed={readingMode}
                    title={t(
                      locale,
                      readingMode ? "drawer.focusReading.exit" : "drawer.focusReading.enter",
                    )}
                    keyshortcuts="F"
                    testId="drawer-focus-reading-toggle"
                    className="triage-focus-toggle"
                  >
                    <BookOpen size={16} weight={readingMode ? "fill" : "regular"} />
                  </IconButton>
                  <IconButton label={t(locale, "drawer.closeAria")} onClick={onClose}>
                    <X size={16} weight="regular" />
                  </IconButton>
                </div>
              </div>
              <DrawerSectionNav
                locale={locale}
                repoName={repo.fullName}
                groups={groups}
                panelRef={panelRef}
              />
            </div>

            <span className="sr-only" role="status" aria-live="polite">
              {loading ? t(locale, "drawer.loading") : ""}
            </span>
            <div
              className="triage-body flex flex-1 flex-col px-4 pb-10 pt-6 sm:px-6"
              aria-busy={loading}
            >
              <div className="triage-measure flex flex-1 flex-col gap-10">
              <DrawerGroup id="overview" locale={locale}>
                {/* Identity: 28px above the conclusion, a little closer than the other sections */}
                <div className="-mb-1">
                  <p
                    className="font-mono-code m-0 truncate text-[12.5px] leading-[1.4]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {owner}/
                  </p>
                  <h2
                    ref={titleRef}
                    className="m-0 break-words text-[26px] font-semibold leading-[1.2] tracking-[-0.028em]"
                    style={{ color: "var(--ink)" }}
                  >
                    {name}
                  </h2>
                  <div
                    className="tabular mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Star size={13} weight="regular" />
                      {isBlankRepo(repo) ? "–" : formatStars(repo.stars)}
                    </span>
                    <StarSparkline
                      locale={locale}
                      points={starHistory?.[repo.fullName.toLowerCase()]}
                    />
                    {repo.language && (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="h-[7px] w-[7px] shrink-0 rounded-full"
                          style={{ background: languageColor(repo.language) }}
                        />
                        {repo.language}
                      </span>
                    )}
                    {repo.pushedAt && (
                      <span>
                        {t(locale, "drawer.lastPushed", { date: repo.pushedAt.slice(0, 10) })}
                      </span>
                    )}
                    {repo.archived && (
                      <span className="badge-subtle">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{ background: "var(--status-danger)" }}
                        />
                        {t(locale, "drawer.archived")}
                      </span>
                    )}
                    <RepoLicense locale={locale} license={repo.license} />
                    {decision?.decision === "keep" && (
                      <StarSyncIndicator
                        locale={locale}
                        repo={repo.fullName}
                        status={starSyncStatus?.[repo.fullName]}
                        onRetry={onRetryStarSync}
                      />
                    )}
                  </div>
                </div>

                {/* 1. The one-sentence conclusion, then why it matters now */}
                <section
                  style={
                    { "--verdict": verdictInfo?.dotColor ?? "var(--ink-faint)" } as CSSProperties
                  }
                >
                  <div className="mb-2 flex min-h-7 items-center gap-2">
                    <span
                      className="ml-[3px] inline-flex items-center gap-2.5 text-[12px] font-semibold"
                      style={{ color: verdictInfo ? "var(--ink-secondary)" : "var(--ink-muted)" }}
                    >
                      <span aria-hidden="true" className="verdict-dot" />
                      {t(locale, verdictInfo?.labelKey ?? "drawer.noBriefYet")}
                    </span>
                    {brief?.repoKind && (
                      <span data-testid="drawer-repo-kind" className="badge-subtle">
                        {t(locale, REPO_KIND_KEYS[brief.repoKind])}
                      </span>
                    )}
                    <span className="ml-auto inline-flex">
                      {showRefreshText ? (
                        <button
                          type="button"
                          disabled={loading}
                          onClick={onRefresh}
                          className="btn-secondary h-7"
                          style={{ padding: "0 10px", fontSize: 12 }}
                        >
                          <ArrowsClockwise
                            size={13}
                            weight="regular"
                            className={loading ? "animate-spin" : ""}
                          />
                          {refreshLabel}
                        </button>
                      ) : (
                        <IconButton label={refreshLabel} onClick={onRefresh} disabled={loading}>
                          <ArrowsClockwise
                            size={15}
                            weight="regular"
                            className={loading ? "animate-spin" : ""}
                          />
                        </IconButton>
                      )}
                    </span>
                  </div>

                  <p
                    data-testid="drawer-conclusion"
                    className="verdict-conclusion m-0 break-words text-[20px] font-medium leading-[1.6]"
                    style={{ color: "var(--ink)", opacity: brief ? staleOpacity : 1 }}
                  >
                    <EditorialText>
                      {brief?.oneLiner || repo.description || t(locale, "drawer.noDescription")}
                    </EditorialText>
                  </p>

                  {brief?.whyTrending && (
                    <div
                      data-testid="drawer-why-trending"
                      className="callout-starlight mt-5"
                      style={{ opacity: staleOpacity }}
                    >
                      <h3 className="text-starlight m-0 mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold leading-[1.4]">
                        <TrendUp size={13} weight="bold" aria-hidden="true" />
                        {t(locale, "drawer.whyTrending")}
                      </h3>
                      <p
                        className="m-0 break-words text-[14.5px] leading-[1.75]"
                        style={{ color: "var(--ink)" }}
                      >
                        <EditorialText>{brief.whyTrending}</EditorialText>
                      </p>
                    </div>
                  )}
                </section>

                {/* First analysis of this repo */}
                {showInitialSkeleton && <SkeletonBlock lines={[92, 78, 86, 64]} />}

                {/* 2. Highlights */}
                {visibleHighlights.length > 0 && (
                  <section style={{ opacity: staleOpacity }}>
                    <SectionHeading>{t(locale, "drawer.highlights")}</SectionHeading>
                    <BulletList items={visibleHighlights} />
                    {hiddenHighlightCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowAllHighlights(true)}
                        className="ml-[14px] mt-2 cursor-pointer border-0 bg-transparent p-0 text-[12.5px] font-medium hover:underline"
                        style={{ color: "var(--signal-accent)" }}
                      >
                        {t(locale, "drawer.highlightsMore", { count: hiddenHighlightCount })}
                      </button>
                    )}
                  </section>
                )}

                {/* 3. Community discussion */}
                {brief?.communityBuzz && brief.communityBuzz.length > 0 && (
                  <section data-testid="drawer-community-buzz" style={{ opacity: staleOpacity }}>
                    <SectionHeading>{t(locale, "drawer.communityBuzz")}</SectionHeading>
                    <BulletList items={brief.communityBuzz} />
                  </section>
                )}

                <RepoVelocity
                  key={`velocity:${repo.fullName}`}
                  locale={locale}
                  points={starHistory?.[repo.fullName.toLowerCase()]}
                />
              </DrawerGroup>

              {groups.includes("context") && (
                <DrawerGroup id="context" locale={locale}>
                  {/* 4. How it relates to the reader */}
                  {showsContext && (
                    <section>
                      <SectionHeading>{t(locale, "drawer.context")}</SectionHeading>
                      <div className="space-y-4">
                        {brief?.libraryComparison && (
                          <div>
                            <SubHeading>{t(locale, "drawer.libraryComparison")}</SubHeading>
                            <p
                              className="m-0 max-w-[68ch] break-words text-[14.5px] leading-[1.75]"
                              style={{ color: "var(--ink-secondary)" }}
                            >
                              <EditorialText>{brief.libraryComparison}</EditorialText>
                            </p>
                          </div>
                        )}
                        {starredBy.length > 0 && (
                          <div>
                            <SubHeading>{t(locale, "drawer.starredBy")}</SubHeading>
                            <div data-testid="drawer-starred-by" className="pt-1.5">
                              <ResonanceTimeline
                                locale={locale}
                                stars={starSources}
                                avatarUrlFor={(login) => peopleByLogin.get(login.toLowerCase())?.avatarUrl}
                              />
                              <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                                {starSources.map((s) => {
                                  const person = peopleByLogin.get(s.login.toLowerCase());
                                  const personClass =
                                    "group/person inline-flex min-w-0 max-w-full items-center gap-2 text-[12.5px] no-underline [@media(pointer:coarse)]:min-h-11";
                                  const label = (
                                    <>
                                      {person?.displayName && (
                                        <span
                                          className="min-w-0 truncate font-medium group-hover/person:underline"
                                          style={{ color: "var(--ink)" }}
                                        >
                                          {person.displayName}
                                        </span>
                                      )}
                                      <span
                                        className="font-mono-code min-w-0 truncate group-hover/person:underline"
                                        style={{
                                          color: person?.displayName ? "var(--ink-secondary)" : "var(--ink)",
                                        }}
                                      >
                                        @{s.login}
                                      </span>
                                      <span
                                        className="tabular shrink-0 text-[12px]"
                                        style={{ color: "var(--ink-muted)" }}
                                        title={s.starredAt.slice(0, 10)}
                                      >
                                        {s.starredAt && formatRelativeTime(s.starredAt, locale)}
                                      </span>
                                    </>
                                  );
                                  return getCuratorPreview ? (
                                    <CuratorPreviewTrigger
                                      key={s.login}
                                      locale={locale}
                                      people={[{ login: s.login, avatarUrl: person?.avatarUrl }]}
                                      getPreview={getCuratorPreview}
                                      onFilterByCurator={onFilterByCurator}
                                      requirePointerMovement
                                    >
                                      <span className={`${personClass} [@media(pointer:fine)]:min-h-6`}>{label}</span>
                                    </CuratorPreviewTrigger>
                                  ) : (
                                    <a
                                      key={s.login}
                                      href={`https://github.com/${s.login}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={personClass}
                                    >
                                      {label}
                                    </a>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </section>
                  )}

                  {/* 5. The reader's own note and tags */}
                  {decision && showsNotes && (
                    <section data-testid="drawer-notes">
                      <SectionHeading>{t(locale, "drawer.notes.heading")}</SectionHeading>
                      {onUpdateNote ? (
                        <NoteEditor
                          key={decision.repo}
                          locale={locale}
                          decision={decision}
                          onSave={onUpdateNote}
                          noteRef={noteRef}
                          tagRef={tagRef}
                        />
                      ) : (
                        <>
                          {decision.note && (
                            <p
                              className="m-0 whitespace-pre-wrap break-words text-[14.5px] leading-[1.75]"
                              style={{ color: "var(--ink-secondary)" }}
                            >
                              {decision.note}
                            </p>
                          )}
                          {decision.tags && decision.tags.length > 0 && (
                            <div
                              className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 font-mono-code text-[11.5px]"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              {decision.tags.map((tag) => (
                                <span key={tag}>#{tag}</span>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </section>
                  )}

                  {/* 6. Where to look next */}
                  {repos && (
                    <SimilarStarredList
                      locale={locale}
                      repoFullName={repo.fullName}
                      repos={repos}
                      libraryRepos={libraryRepos}
                      summaries={summaries}
                      onOpenRepo={openSimilar}
                      onCompare={setComparing}
                    explainEmpty={!showsContext && !showsNotes}
                    />
                  )}
                </DrawerGroup>
              )}

              {fetched && (
                <DrawerGroup id="health" locale={locale} card>
                  {/* 7. How well it is looked after */}
                  <AppErrorBoundary key={`vitality:${repo.fullName}`} locale={locale}>
                    <Suspense fallback={<DrawerSectionPlaceholder className="min-h-[86px]" />}>
                      <RepoVitalitySection repo={repo} locale={locale} />
                    </Suspense>
                  </AppErrorBoundary>

                  {/* 8. Whether it is safe to build on */}
                  <AppErrorBoundary key={`posture:${repo.fullName}`} locale={locale}>
                    <Suspense fallback={<DrawerSectionPlaceholder className="min-h-[107px] sm:min-h-[84px]" />}>
                      <SupplyChainPostureSection repo={repo} locale={locale} />
                    </Suspense>
                  </AppErrorBoundary>
                </DrawerGroup>
              )}

              <DrawerGroup id="decision" locale={locale} card>
                {/* 9. How it compares with what the library already has */}
                {fetched && (
                  <AppErrorBoundary key={`scorecard:${repo.fullName}`} locale={locale}>
                    <Suspense fallback={<DrawerSectionPlaceholder className="min-h-[86px] sm:min-h-[68px]" />}>
                      <DecisionScorecardSection
                        repo={repo}
                        repos={repos}
                        libraryRepos={libraryRepos}
                        events={events}
                        tastemakers={tastemakers ?? NO_PEOPLE}
                        locale={locale}
                      />
                    </Suspense>
                  </AppErrorBoundary>
                )}

                {/* 10. When to check the decision again; says so itself when there is none yet */}
                <AppErrorBoundary key={`revisit:${repo.fullName}`} locale={locale}>
                  <Suspense
                    fallback={
                      <DrawerSectionPlaceholder
                        className={decision?.decision === "keep" ? "min-h-[69px]" : "min-h-[87px] sm:min-h-[69px]"}
                      />
                    }
                  >
                    <DecisionRevisitSection repo={repo} decision={decision} locale={locale} />
                  </Suspense>
                </AppErrorBoundary>
              </DrawerGroup>

              {groups.includes("practice") && (
                <DrawerGroup id="practice" locale={locale} card>
                  {/* 11. How to contribute to it */}
                  {fetched && (
                    <AppErrorBoundary key={`blueprint:${repo.fullName}`} locale={locale}>
                      <Suspense fallback={<DrawerSectionPlaceholder className="min-h-[86px] sm:min-h-[68px]" />}>
                        <ContributionBlueprintSection repo={repo} locale={locale} />
                      </Suspense>
                    </AppErrorBoundary>
                  )}

                  {/* 12. Which projects of the library the reader's own project depends on */}
                  {repos && libraryRepos && openSimilar && (
                    <AppErrorBoundary key={`stack:${repo.fullName}`} locale={locale}>
                      <Suspense fallback={<DrawerSectionPlaceholder className="min-h-[86px] sm:min-h-[68px]" />}>
                        <StackManifestSection
                          repoFullName={repo.fullName}
                          repos={repos}
                          libraryRepos={libraryRepos}
                          locale={locale}
                          onOpenRepo={openSimilar}
                        />
                      </Suspense>
                    </AppErrorBoundary>
                  )}
                </DrawerGroup>
              )}

              <DrawerGroup id="sources" locale={locale} card>
                {/* 13. The source itself; nothing is requested until it is opened */}
                <ReadmePreview
                  key={`readme:${repo.fullName}`}
                  repo={repo}
                  brief={brief}
                  locale={locale}
                  onLoadReadme={onLoadReadme}
                />

                {/* 14. What changed lately; nothing is requested until it is opened */}
                <AppErrorBoundary key={`releases:${repo.fullName}`} locale={locale}>
                  <Suspense fallback={<DrawerSectionPlaceholder className="min-h-[86px] sm:min-h-[68px]" />}>
                    <ReleaseNotesSection repo={repo} locale={locale} />
                  </Suspense>
                </AppErrorBoundary>

                {/* 15. Everything a second look needs: closed by default */}
                {hasDetails && (
                  <details key={repo.fullName} data-testid="drawer-details">
                    <summary className="drawer-section-line list-none select-none [&::-webkit-details-marker]:hidden">
                      {t(locale, "drawer.details")}
                      <CaretDown size={13} aria-hidden="true" className="drawer-section-caret" />
                    </summary>
                    <div className="drawer-section-body space-y-4">
                      {brief?.healthSignal && (
                        <div>
                          <SubHeading>{t(locale, "drawer.health")}</SubHeading>
                          <p
                            className="m-0 text-[13px] leading-[1.6]"
                            style={{ color: "var(--ink-secondary)" }}
                          >
                            <EditorialText>{brief.healthSignal}</EditorialText>
                          </p>
                        </div>
                      )}

                      {brief && brief.evidence.length > 0 && (
                        <div>
                          <SubHeading>{t(locale, "drawer.evidence")}</SubHeading>
                          <div className="space-y-2">
                            {brief.evidence.map((ev, idx) => (
                              <div key={idx} className="text-[13px] leading-[1.6]">
                                <div className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                                  {ev.label}
                                </div>
                                <div className="break-words" style={{ color: "var(--ink-muted)" }}>
                                  {ev.excerpt}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {brief && (
                        <div>
                          <SubHeading>{copy.analysisHeading}</SubHeading>
                          <div
                            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px]"
                            style={{ color: "var(--ink-secondary)" }}
                          >
                            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: "var(--ink)" }}>
                              <span
                                className="status-dot"
                                style={{
                                  background:
                                    brief.mode === "agent" ? "var(--status-ok)" : "var(--ink-faint)",
                                }}
                              />
                              {brief.mode === "agent" ? copy.agent : copy.heuristic}
                            </span>
                            {brief.mode === "heuristic" && llmEnabled && (
                              <span style={{ color: "var(--status-warn)" }}>{copy.heuristicFallback}</span>
                            )}
                            {brief.model && (
                              <span className="inline-flex items-center gap-1.5">
                                <span style={{ color: "var(--ink-muted)" }}>{copy.model}</span>
                                <span className="font-mono-code text-[12px]">{brief.model}</span>
                              </span>
                            )}
                            {brief.stats && (
                              <>
                                <span className="tabular">{copy.toolCalls(brief.stats.toolCalls)}</span>
                                <span className="tabular inline-flex items-center gap-1.5">
                                  <span style={{ color: "var(--ink-muted)" }}>{copy.duration}</span>
                                  {formatDuration(brief.stats.durationMs)}
                                </span>
                              </>
                            )}
                          </div>
                          {brief.mode === "heuristic" && (
                            <p
                              data-testid="brief-fallback"
                              className="mt-1.5 mb-0 break-words text-[12px] leading-[1.5]"
                              style={{ color: fallbackText ? "var(--status-warn)" : "var(--ink-muted)" }}
                            >
                              {fallbackText || copy.heuristicNote}
                            </p>
                          )}
                          {brief.stats?.truncatedByBudget && !fallbackText && (
                            <p
                              className="mt-1.5 mb-0 text-[12px] leading-[1.5]"
                              style={{ color: "var(--status-warn)" }}
                            >
                              {copy.truncated}
                            </p>
                          )}

                          {trace.length > 0 && (
                            <details className="group mt-3">
                              <summary className="flex cursor-pointer list-none items-center justify-between text-[12px] font-medium select-none text-[var(--ink-muted)] hover:text-[var(--ink-secondary)] transition-colors duration-150">
                                <span>{copy.traceTitle(trace.length)}</span>
                                <CaretDown
                                  size={13}
                                  weight="regular"
                                  className="transition-transform duration-150 group-open:rotate-180"
                                />
                              </summary>
                              <ol
                                className="mt-3 m-0 list-none space-y-3 border-t pl-0 pt-3"
                                style={{ borderColor: "var(--border-subtle)" }}
                              >
                                {trace.map((step) => {
                                  const statusLabel =
                                    step.status === "ok"
                                      ? copy.statusOk
                                      : step.status === "error"
                                        ? copy.statusError
                                        : copy.statusSkipped;
                                  const statusColor =
                                    step.status === "ok"
                                      ? "var(--status-ok)"
                                      : step.status === "error"
                                        ? "var(--status-danger)"
                                        : "var(--ink-muted)";
                                  const inputText = previewInput(step.input);
                                  return (
                                    <li key={step.step} className="text-[12.5px]">
                                      <div className="flex items-baseline gap-2">
                                        <span className="tabular text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                                          #{step.step}
                                        </span>
                                        <code
                                          className="font-mono-code text-[12px] font-medium"
                                          style={{ color: "var(--ink)" }}
                                        >
                                          {step.action}
                                        </code>
                                        <span className="text-[11.5px] font-medium" style={{ color: statusColor }}>
                                          {statusLabel}
                                        </span>
                                        <span
                                          className="tabular ml-auto text-[11.5px]"
                                          style={{ color: "var(--ink-muted)" }}
                                        >
                                          {formatDuration(step.durationMs)}
                                        </span>
                                      </div>
                                      {inputText && (
                                        <div
                                          className="font-mono-code mt-0.5 break-all text-[11.5px]"
                                          style={{ color: "var(--ink-muted)" }}
                                        >
                                          {inputText}
                                        </div>
                                      )}
                                      {step.summary && (
                                        <div
                                          className="mt-0.5 leading-[1.5]"
                                          style={{ color: "var(--ink-secondary)" }}
                                        >
                                          {step.summary}
                                        </div>
                                      )}
                                    </li>
                                  );
                                })}
                              </ol>
                            </details>
                          )}
                        </div>
                      )}

                      {showOriginalDescription && (
                        <p
                          className="m-0 break-words text-[13px] leading-[1.6]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          <EditorialText>
                            {t(locale, "drawer.originalDesc", { desc: repo.description })}
                          </EditorialText>
                        </p>
                      )}

                      {repo.topics.length > 0 && (
                        <div>
                          <SubHeading>{t(locale, "explore.why.topicsLabel")}</SubHeading>
                          <div
                            className="font-mono-code flex flex-wrap gap-x-2.5 gap-y-1 text-[12px]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {repo.topics.slice(0, 8).map((topic) => (
                              <span key={topic}>#{topic}</span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </details>
                )}
              </DrawerGroup>
              </div>
            </div>

            <div
              ref={footerRef}
              data-testid="drawer-footer"
              className="triage-footer sticky bottom-0 z-10 shrink-0 border-t"
              style={{ background: "var(--surface-elevated)", borderColor: "var(--divider)" }}
            >
              {!decision && remarkOpen && (
                <div className="px-4 pt-3 sm:px-6">
                  <input
                    ref={remarkRef}
                    value={remarkText}
                    onChange={(ev) => setRemark({ repo: repo.fullName, text: ev.target.value })}
                    onBlur={() => {
                      if (!remarkText.trim()) setRemarkOpen(false);
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key !== "Enter" || ev.repeat || ev.nativeEvent.isComposing) return;
                      ev.preventDefault();
                      // Leave the field so S / J / K work on the next repo.
                      panelRef.current?.focus({ preventScroll: true });
                      keep();
                    }}
                    aria-label={t(locale, "drawer.notes.remarkAria")}
                    aria-keyshortcuts="N"
                    enterKeyHint="done"
                    placeholder={t(locale, "drawer.notes.remarkPlaceholder")}
                    className="field-input block h-9 text-[13px]"
                  />
                </div>
              )}

              <div
                ref={footerBarRef}
                data-testid="drawer-footer-bar"
                role="group"
                tabIndex={-1}
                aria-label={decidedStatus || DRAWER_NAV_COPY[locale].decision}
                className="triage-footer-bar flex min-h-[59px] items-center gap-2 px-3 py-1.5 max-sm:gap-1 sm:px-6"
              >
                {!phone && onNavigate && (
                  <div className="-ml-2 flex shrink-0 items-center">
                    {prevButton}
                    {nextButton}
                  </div>
                )}

                {decision ? (
                  <>
                    <span
                      className="ml-auto min-w-0 truncate text-[13px]"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      {decidedStatus}
                    </span>
                    <button type="button" onClick={onUndo} className="btn-secondary shrink-0">
                      {t(locale, "drawer.undoDecision")}
                    </button>
                    {phone && nextButton}
                  </>
                ) : (
                  <>
                    {!remarkOpen && (
                      <button
                        type="button"
                        onClick={() => setRemarkOpen(true)}
                        className="btn-ghost shrink-0"
                        style={{ padding: "0 6px", fontSize: 12.5 }}
                        aria-label={t(locale, "drawer.notes.addRemark")}
                        aria-keyshortcuts="N"
                        title={`${t(locale, "drawer.notes.addRemark")} (N)`}
                      >
                        <NotePencil size={15} weight="regular" className="shrink-0" />
                        <span className="triage-footer-label hidden sm:inline">
                          {t(locale, "drawer.notes.addRemark")}
                        </span>
                      </button>
                    )}

                    <div ref={skipMenuRef} className="triage-skip ml-auto flex sm:relative">
                      <button
                        type="button"
                        onClick={() => {
                          setShowSkipMenu(false);
                          onDecide("skip");
                        }}
                        aria-keyshortcuts="X"
                        className="triage-skip-key btn-secondary max-sm:px-2.5!"
                        style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                      >
                        <span className="triage-footer-label">{t(locale, "drawer.skip")}</span>
                        <span className="hidden sm:inline">
                          <Kbd>X</Kbd>
                        </span>
                      </button>
                      <button
                        ref={skipReasonsRef}
                        type="button"
                        onClick={() => setShowSkipMenu((v) => !v)}
                        aria-expanded={showSkipMenu}
                        aria-keyshortcuts="Shift+X"
                        aria-label={t(locale, "drawer.skipChooseReason")}
                        title={`${t(locale, "drawer.skipChooseReason")} (Shift+X)`}
                        className="btn-secondary -ml-px shrink-0"
                        style={{ padding: 0, borderTopLeftRadius: 0, borderBottomLeftRadius: 0 }}
                      >
                        <CaretDown size={12} weight="regular" aria-hidden="true" />
                      </button>
                      {showSkipMenu && (
                        <div
                          data-testid="drawer-skip-menu"
                          role="group"
                          aria-label={t(locale, "drawer.skipPrompt")}
                          className="triage-skip-menu absolute bottom-[calc(100%+8px)] right-0 z-20 w-60 rounded-[var(--radius-md)] p-1.5"
                          style={{
                            background: "var(--surface-elevated)",
                            boxShadow: "var(--shadow-toast)",
                          }}
                        >
                          <p
                            aria-hidden="true"
                            className="m-0 px-2.5 pb-1.5 pt-1 text-[12px] leading-[1.4]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {t(locale, "drawer.skipPrompt")}
                          </p>
                          {SKIP_REASON_KEYS.map((reasonKey, idx) => (
                            <button
                              key={reasonKey}
                              type="button"
                              onClick={() => {
                                setShowSkipMenu(false);
                                onDecide("skip", undefined, SKIP_REASON_CODES[idx]);
                              }}
                              aria-keyshortcuts={String(idx + 1)}
                              className="btn-ghost h-8 w-full"
                              style={{ justifyContent: "space-between" }}
                            >
                              {t(locale, reasonKey)}
                              <Kbd>{String(idx + 1)}</Kbd>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {phone && nextButton}
                    <button
                      type="button"
                      onClick={keep}
                      aria-keyshortcuts="S"
                      className="triage-keep-key btn-primary max-sm:px-2.5!"
                    >
                      <BookmarkSimple size={15} weight="regular" className="shrink-0 max-sm:hidden" />
                      <span className="triage-footer-label">
                        {t(locale, "drawer.saveToLibrary")}
                      </span>
                      <span className="hidden sm:inline">
                        <Kbd onAccent>S</Kbd>
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      {comparing && (
        <CompareDialog
          tr={tr}
          title={`${name} / ${comparing.fullName.split("/")[1]}`}
          repos={[repo, comparing]}
          events={events}
          tastemakers={tastemakers ?? NO_PEOPLE}
          onClose={() => setComparing(null)}
        />
      )}
      {sharing && (
        <Suspense fallback={null}>
          <ShareCardDialog
            repo={repo}
            brief={brief}
            starredBy={starredBy}
            locale={locale}
            onClose={() => setSharing(false)}
          />
        </Suspense>
      )}
    </ExitWatcher>
  );
}
