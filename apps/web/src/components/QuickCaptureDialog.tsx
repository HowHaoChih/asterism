import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Check, Warning, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import {
  QUICK_CAPTURE_MAX_ITEMS,
  parseGitHubRepoBatch,
  type ParsedGitHubRepo,
  type RepoParseRejection,
  type RepoParseRejectionReason,
} from "../lib/repoUrlParser";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

export interface QuickCaptureSubmission {
  repos: ParsedGitHubRepo[];
  destination: "library" | "explore";
  tags: string[];
  note: string;
}

export interface QuickCaptureDialogProps {
  open: boolean;
  locale?: string;
  existingFullNames?: ReadonlySet<string> | readonly string[];
  isSubmitting?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onSubmit: (submission: QuickCaptureSubmission) => void | Promise<void>;
}

export type QuickCaptureLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export type QuickCaptureDestination = "library" | "explore";

export const QUICK_CAPTURE_LOCALES: readonly QuickCaptureLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export const QUICK_CAPTURE_MAX_TAGS = 8;
export const QUICK_CAPTURE_MAX_NOTE_LENGTH = 500;

/* -------------------------------------------------------------------------- */
/* Localised copy (self contained — the global locale bundle stays untouched) */
/* -------------------------------------------------------------------------- */

export interface QuickCaptureStrings {
  title: string;
  subtitle: string;
  inputLabel: string;
  inputPlaceholder: string;
  inputHint: string;
  destinationLabel: string;
  destinationLibrary: string;
  destinationLibraryHint: string;
  destinationExplore: string;
  destinationExploreHint: string;
  tagsLabel: string;
  tagsPlaceholder: string;
  tagsHint: string;
  noteLabel: string;
  notePlaceholder: string;
  noteHint: string;
  previewLabel: string;
  previewEmpty: string;
  alreadyCaptured: string;
  detected: string;
  invalidTitle: string;
  reasonEmpty: string;
  reasonInvalidHost: string;
  reasonInvalidFormat: string;
  reasonUnsafeScheme: string;
  reasonDuplicate: string;
  reasonLimitExceeded: string;
  submit: string;
  submitting: string;
  cancel: string;
  closeAria: string;
  errorLabel: string;
  shortcutHint: string;
}

export const QUICK_CAPTURE_STRINGS: Record<QuickCaptureLocale, QuickCaptureStrings> = {
  "zh-TW": {
    title: "快速收錄 GitHub 專案",
    subtitle: "貼上 GitHub 連結或 owner/repo，可一次貼上多筆（最多 10 筆）。",
    inputLabel: "GitHub 專案連結",
    inputPlaceholder: "https://github.com/owner/repo\nowner/repo",
    inputHint: "支援 owner/repo、GitHub 網址、SSH 位址與 Markdown 連結。",
    destinationLabel: "收錄位置",
    destinationLibrary: "我的清單",
    destinationLibraryHint: "直接收錄，附上標籤與筆記",
    destinationExplore: "探索",
    destinationExploreHint: "排進「趨勢前沿」，稍後再決定",
    tagsLabel: "標籤（選填）",
    tagsPlaceholder: "ai, agent, typescript",
    tagsHint: "以逗號分隔，最多 8 個標籤。",
    noteLabel: "私人筆記（選填）",
    notePlaceholder: "為什麼想收錄這個專案？",
    noteHint: "最多 500 字，僅自己可見。",
    previewLabel: "將收錄的專案",
    previewEmpty: "尚未貼上任何專案。",
    alreadyCaptured: "已收錄",
    detected: "已偵測 {count} 個專案",
    invalidTitle: "{count} 項無法解析",
    reasonEmpty: "空白項目",
    reasonInvalidHost: "不是 github.com 的網址",
    reasonInvalidFormat: "格式不正確",
    reasonUnsafeScheme: "不安全的連結",
    reasonDuplicate: "重複的專案",
    reasonLimitExceeded: "超過 {max} 筆上限",
    submit: "收錄",
    submitting: "收錄中…",
    cancel: "取消",
    closeAria: "關閉快速收錄",
    errorLabel: "收錄失敗",
    shortcutHint: "按 Ctrl/⌘ + Enter 立即收錄",
  },
  "zh-CN": {
    title: "快速收录 GitHub 项目",
    subtitle: "粘贴 GitHub 链接或 owner/repo，可一次粘贴多条（最多 10 条）。",
    inputLabel: "GitHub 项目链接",
    inputPlaceholder: "https://github.com/owner/repo\nowner/repo",
    inputHint: "支持 owner/repo、GitHub 网址、SSH 地址与 Markdown 链接。",
    destinationLabel: "收录位置",
    destinationLibrary: "我的清单",
    destinationLibraryHint: "直接收录，附上标签与笔记",
    destinationExplore: "探索",
    destinationExploreHint: "排进“趋势前沿”，稍后再决定",
    tagsLabel: "标签（选填）",
    tagsPlaceholder: "ai, agent, typescript",
    tagsHint: "以逗号分隔，最多 8 个标签。",
    noteLabel: "私人笔记（选填）",
    notePlaceholder: "为什么想收录这个项目？",
    noteHint: "最多 500 字，仅自己可见。",
    previewLabel: "将收录的项目",
    previewEmpty: "尚未粘贴任何项目。",
    alreadyCaptured: "已收录",
    detected: "已检测 {count} 个项目",
    invalidTitle: "{count} 项无法解析",
    reasonEmpty: "空白项目",
    reasonInvalidHost: "不是 github.com 的网址",
    reasonInvalidFormat: "格式不正确",
    reasonUnsafeScheme: "不安全的链接",
    reasonDuplicate: "重复的项目",
    reasonLimitExceeded: "超过 {max} 条上限",
    submit: "收录",
    submitting: "收录中…",
    cancel: "取消",
    closeAria: "关闭快速收录",
    errorLabel: "收录失败",
    shortcutHint: "按 Ctrl/⌘ + Enter 立即收录",
  },
  en: {
    title: "Quick capture GitHub repos",
    subtitle: "Paste GitHub links or owner/repo. Several at once, up to 10.",
    inputLabel: "GitHub repository links",
    inputPlaceholder: "https://github.com/owner/repo\nowner/repo",
    inputHint: "Accepts owner/repo, GitHub URLs, SSH remotes and Markdown links.",
    destinationLabel: "Destination",
    destinationLibrary: "Library",
    destinationLibraryHint: "Save straight into your Library",
    destinationExplore: "Explore",
    destinationExploreHint: "Queue under Trending and decide later",
    tagsLabel: "Tags (optional)",
    tagsPlaceholder: "ai, agent, typescript",
    tagsHint: "Comma separated, up to 8 tags.",
    noteLabel: "Private note (optional)",
    notePlaceholder: "Why do you want to keep this repo?",
    noteHint: "Up to 500 characters, visible only to you.",
    previewLabel: "Repos ready to capture",
    previewEmpty: "Nothing pasted yet.",
    alreadyCaptured: "Captured",
    detected: "{count} repositories detected",
    invalidTitle: "{count} entries could not be parsed",
    reasonEmpty: "Empty entry",
    reasonInvalidHost: "Not a github.com URL",
    reasonInvalidFormat: "Invalid format",
    reasonUnsafeScheme: "Unsafe link",
    reasonDuplicate: "Duplicate entry",
    reasonLimitExceeded: "Exceeds the {max} item limit",
    submit: "Capture",
    submitting: "Capturing…",
    cancel: "Cancel",
    closeAria: "Close quick capture",
    errorLabel: "Capture failed",
    shortcutHint: "Press Ctrl/⌘ + Enter to capture",
  },
  ja: {
    title: "GitHub リポジトリをクイック追加",
    subtitle: "GitHub リンクまたは owner/repo を貼り付け。複数まとめて（最大 10 件）。",
    inputLabel: "GitHub リポジトリのリンク",
    inputPlaceholder: "https://github.com/owner/repo\nowner/repo",
    inputHint: "owner/repo、GitHub URL、SSH リモート、Markdown リンクに対応。",
    destinationLabel: "追加先",
    destinationLibrary: "マイリスト",
    destinationLibraryHint: "タグとメモを付けてそのまま保存",
    destinationExplore: "探索",
    destinationExploreHint: "「トレンド」に入れて、あとで決める",
    tagsLabel: "タグ（任意）",
    tagsPlaceholder: "ai, agent, typescript",
    tagsHint: "カンマ区切り、最大 8 個。",
    noteLabel: "非公開メモ（任意）",
    notePlaceholder: "なぜこのリポジトリを保存しますか？",
    noteHint: "最大 500 字、自分だけに表示されます。",
    previewLabel: "追加対象",
    previewEmpty: "まだ何も貼り付けていません。",
    alreadyCaptured: "追加済み",
    detected: "{count} 件を検出",
    invalidTitle: "{count} 件を解析できませんでした",
    reasonEmpty: "空の項目",
    reasonInvalidHost: "github.com の URL ではありません",
    reasonInvalidFormat: "形式が不正です",
    reasonUnsafeScheme: "安全でないリンク",
    reasonDuplicate: "重複しています",
    reasonLimitExceeded: "{max} 件の上限を超えています",
    submit: "追加",
    submitting: "追加中…",
    cancel: "キャンセル",
    closeAria: "クイック追加を閉じる",
    errorLabel: "追加に失敗しました",
    shortcutHint: "Ctrl/⌘ + Enter で追加",
  },
  ko: {
    title: "GitHub 저장소 빠른 추가",
    subtitle: "GitHub 링크 또는 owner/repo를 붙여넣으세요. 한 번에 최대 10개.",
    inputLabel: "GitHub 저장소 링크",
    inputPlaceholder: "https://github.com/owner/repo\nowner/repo",
    inputHint: "owner/repo, GitHub URL, SSH 원격 주소, Markdown 링크를 지원합니다.",
    destinationLabel: "저장 위치",
    destinationLibrary: "내 목록",
    destinationLibraryHint: "태그와 메모를 붙여 바로 저장",
    destinationExplore: "탐색",
    destinationExploreHint: "‘트렌딩’에 넣고 나중에 결정",
    tagsLabel: "태그 (선택)",
    tagsPlaceholder: "ai, agent, typescript",
    tagsHint: "쉼표로 구분, 최대 8개.",
    noteLabel: "비공개 메모 (선택)",
    notePlaceholder: "왜 이 저장소를 보관하나요?",
    noteHint: "최대 500자, 나만 볼 수 있습니다.",
    previewLabel: "추가할 저장소",
    previewEmpty: "아직 붙여넣은 항목이 없습니다.",
    alreadyCaptured: "추가됨",
    detected: "{count}개 저장소 감지됨",
    invalidTitle: "{count}개 항목을 해석할 수 없습니다",
    reasonEmpty: "빈 항목",
    reasonInvalidHost: "github.com URL이 아닙니다",
    reasonInvalidFormat: "형식이 올바르지 않습니다",
    reasonUnsafeScheme: "안전하지 않은 링크",
    reasonDuplicate: "중복 항목",
    reasonLimitExceeded: "{max}개 제한을 초과했습니다",
    submit: "추가",
    submitting: "추가 중…",
    cancel: "취소",
    closeAria: "빠른 추가 닫기",
    errorLabel: "추가 실패",
    shortcutHint: "Ctrl/⌘ + Enter 로 추가",
  },
};

/** Resolve an arbitrary locale string to a supported locale, unknown → `en`. */
export function resolveQuickCaptureLocale(locale?: string | null): QuickCaptureLocale {
  if (!locale || typeof locale !== "string") return "en";
  const cleaned = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned) return "en";
  if (cleaned === "zh-tw" || cleaned.startsWith("zh-hant") || cleaned === "zh-hk" || cleaned === "zh-mo") {
    return "zh-TW";
  }
  if (cleaned === "zh-cn" || cleaned.startsWith("zh-hans") || cleaned === "zh-sg") {
    return "zh-CN";
  }
  if (cleaned === "en" || cleaned.startsWith("en-")) return "en";
  if (cleaned === "ja" || cleaned.startsWith("ja-")) return "ja";
  if (cleaned === "ko" || cleaned.startsWith("ko-")) return "ko";
  return "en";
}

function formatTemplate(template: string, params: Record<string, string | number>): string {
  let output = template;
  for (const [key, value] of Object.entries(params)) {
    output = output.replaceAll(`{${key}}`, String(value));
  }
  return output;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Split a comma separated tag list: trimmed, de-duplicated, capped at 8. */
export function sanitizeQuickCaptureTags(raw: string): string[] {
  if (typeof raw !== "string") return [];
  const parts = raw.split(/[,，、]/);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const tag = part.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length >= QUICK_CAPTURE_MAX_TAGS) break;
  }
  return result;
}

/** Trim a private note and cap it at 500 characters. */
export function sanitizeQuickCaptureNote(raw: string): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, QUICK_CAPTURE_MAX_NOTE_LENGTH);
}

/** Normalise the "already captured" set into lowercase full names. */
export function normalizeExistingFullNames(
  input?: ReadonlySet<string> | readonly string[],
): Set<string> {
  const result = new Set<string>();
  if (!input) return result;
  const values = typeof (input as ReadonlySet<string>).has === "function"
    ? Array.from(input as ReadonlySet<string>)
    : (input as readonly string[]);
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim().toLowerCase();
    if (trimmed) result.add(trimmed);
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Form state machine                                                          */
/* -------------------------------------------------------------------------- */

export interface QuickCaptureFormState {
  text: string;
  destination: QuickCaptureDestination;
  tags: string;
  note: string;
}

export type QuickCaptureFormAction =
  | { type: "setText"; value: string }
  | { type: "setDestination"; value: QuickCaptureDestination }
  | { type: "setTags"; value: string }
  | { type: "setNote"; value: string }
  | { type: "reset" };

export const INITIAL_QUICK_CAPTURE_STATE: QuickCaptureFormState = {
  text: "",
  destination: "library",
  tags: "",
  note: "",
};

export function quickCaptureReducer(
  state: QuickCaptureFormState,
  action: QuickCaptureFormAction,
): QuickCaptureFormState {
  switch (action.type) {
    case "setText":
      return { ...state, text: action.value };
    case "setDestination":
      return { ...state, destination: action.value };
    case "setTags":
      return { ...state, tags: action.value };
    case "setNote":
      return { ...state, note: action.value };
    case "reset":
      return INITIAL_QUICK_CAPTURE_STATE;
    default:
      return state;
  }
}

export interface QuickCapturePreview {
  valid: ParsedGitHubRepo[];
  rejected: RepoParseRejection[];
  newRepos: ParsedGitHubRepo[];
  capturedRepos: ParsedGitHubRepo[];
  canSubmit: boolean;
}

/** Derive the live preview (parsed repos, rejections, what is new) from state. */
export function selectQuickCapturePreview(
  state: QuickCaptureFormState,
  existingFullNames?: ReadonlySet<string> | readonly string[],
): QuickCapturePreview {
  const existing = normalizeExistingFullNames(existingFullNames);
  const { valid, rejected } = parseGitHubRepoBatch(state.text, QUICK_CAPTURE_MAX_ITEMS);
  const newRepos: ParsedGitHubRepo[] = [];
  const capturedRepos: ParsedGitHubRepo[] = [];
  for (const repo of valid) {
    if (existing.has(repo.fullName.toLowerCase())) {
      capturedRepos.push(repo);
    } else {
      newRepos.push(repo);
    }
  }
  return {
    valid,
    rejected,
    newRepos,
    capturedRepos,
    canSubmit: newRepos.length > 0,
  };
}

/** Build the submission payload, or `null` when there is nothing new to capture. */
export function buildQuickCaptureSubmission(
  state: QuickCaptureFormState,
  existingFullNames?: ReadonlySet<string> | readonly string[],
): QuickCaptureSubmission | null {
  const preview = selectQuickCapturePreview(state, existingFullNames);
  if (!preview.canSubmit) return null;
  return {
    repos: preview.newRepos,
    destination: state.destination,
    tags: sanitizeQuickCaptureTags(state.tags),
    note: sanitizeQuickCaptureNote(state.note),
  };
}

/* -------------------------------------------------------------------------- */
/* Keyboard handling                                                          */
/* -------------------------------------------------------------------------- */

export interface QuickCaptureKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  preventDefault?: () => void;
}

export interface QuickCaptureKeyContext {
  canSubmit: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: () => void;
}

/** `Ctrl+Enter` / `Cmd+Enter` is the capture shortcut. */
export function isQuickCaptureSubmitShortcut(event: QuickCaptureKeyEvent): boolean {
  return event.key === "Enter" && (event.ctrlKey === true || event.metaKey === true);
}

/** Shared key handler: `Escape` closes, `Ctrl/Cmd+Enter` submits. */
export function handleQuickCaptureKeyDown(
  event: QuickCaptureKeyEvent,
  context: QuickCaptureKeyContext,
): boolean {
  if (event.key === "Escape") {
    event.preventDefault?.();
    context.onClose();
    return true;
  }
  if (isQuickCaptureSubmitShortcut(event) && context.canSubmit && !context.isSubmitting) {
    event.preventDefault?.();
    context.onSubmit();
    return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Presentational pieces                                                       */
/* -------------------------------------------------------------------------- */

export interface QuickCaptureRepoChipsProps {
  repos: readonly ParsedGitHubRepo[];
  existingFullNames?: ReadonlySet<string> | readonly string[];
  locale?: string;
}

export function QuickCaptureRepoChips({
  repos,
  existingFullNames,
  locale,
}: QuickCaptureRepoChipsProps) {
  const strings = QUICK_CAPTURE_STRINGS[resolveQuickCaptureLocale(locale)];
  const existing = normalizeExistingFullNames(existingFullNames);
  if (repos.length === 0) return null;
  return (
    <ul
      className="m-0 flex list-none flex-wrap gap-2 p-0"
      aria-label={strings.previewLabel}
    >
      {repos.map((repo) => {
        const captured = existing.has(repo.fullName.toLowerCase());
        return (
          <li
            key={repo.fullName.toLowerCase()}
            className="inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-[12.5px]"
            style={{ borderColor: "var(--border)", background: "var(--surface-subtle)" }}
          >
            <a
              href={repo.normalizedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono-code no-underline"
              style={{ color: "var(--ink)" }}
            >
              {repo.fullName}
            </a>
            {captured && (
              <span
                className="inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 text-[11px]"
                style={{
                  background: "var(--status-ok-soft)",
                  color: "var(--status-ok)",
                }}
              >
                <Check size={11} weight="bold" aria-hidden="true" />
                {strings.alreadyCaptured}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export interface QuickCaptureRejectionListProps {
  rejected: readonly RepoParseRejection[];
  locale?: string;
}

export function QuickCaptureRejectionList({
  rejected,
  locale,
}: QuickCaptureRejectionListProps) {
  const strings = QUICK_CAPTURE_STRINGS[resolveQuickCaptureLocale(locale)];
  if (rejected.length === 0) return null;
  return (
    <div
      role="status"
      className="flex flex-col gap-1.5 rounded-md border px-3 py-2"
      style={{ borderColor: "var(--status-danger)", background: "var(--status-danger-soft)" }}
    >
      <div
        className="flex items-center gap-1.5 text-[12px] font-medium"
        style={{ color: "var(--status-danger)" }}
      >
        <Warning size={13} weight="regular" aria-hidden="true" />
        {formatTemplate(strings.invalidTitle, { count: rejected.length })}
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {rejected.map((item, index) => (
          <li
            key={`${item.reason}-${index}`}
            className="font-mono-code text-[11.5px]"
            style={{ color: "var(--ink-secondary)" }}
          >
            {item.input || "—"} — {describeRejection(item.reason, strings)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function describeRejection(
  reason: RepoParseRejectionReason,
  strings: QuickCaptureStrings,
): string {
  switch (reason) {
    case "empty":
      return strings.reasonEmpty;
    case "invalid_host":
      return strings.reasonInvalidHost;
    case "invalid_format":
      return strings.reasonInvalidFormat;
    case "unsafe_scheme":
      return strings.reasonUnsafeScheme;
    case "duplicate":
      return strings.reasonDuplicate;
    case "limit_exceeded":
      return formatTemplate(strings.reasonLimitExceeded, { max: QUICK_CAPTURE_MAX_ITEMS });
    default:
      return strings.reasonInvalidFormat;
  }
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                      */
/* -------------------------------------------------------------------------- */

export function QuickCaptureDialog({
  open,
  locale,
  existingFullNames,
  isSubmitting = false,
  errorMessage = null,
  onClose,
  onSubmit,
}: QuickCaptureDialogProps) {
  const [state, dispatch] = useReducer(quickCaptureReducer, INITIAL_QUICK_CAPTURE_STATE);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // Declared before the effect that focuses the text field: the hook has to record the opener.
  const panelRef = useDialogFocus<HTMLDivElement>(open, { onClose });

  const activeLocale = resolveQuickCaptureLocale(locale);
  const strings = QUICK_CAPTURE_STRINGS[activeLocale];

  const preview = useMemo(
    () => selectQuickCapturePreview(state, existingFullNames),
    [state, existingFullNames],
  );

  const isBusy = isSubmitting === true;
  const canSubmit = preview.canSubmit && !isBusy;

  useEffect(() => {
    if (!open) return;
    dispatch({ type: "reset" });
    textareaRef.current?.focus();
  }, [open]);

  const submit = useCallback(() => {
    if (isBusy) return;
    const submission = buildQuickCaptureSubmission(state, existingFullNames);
    if (!submission) return;
    void onSubmit(submission);
  }, [isBusy, onSubmit, state, existingFullNames]);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      // Keys that only choose or dismiss an IME candidate belong to the input method.
      if (event.nativeEvent.isComposing) {
        if (event.key === "Escape") event.preventDefault();
        return;
      }
      handleQuickCaptureKeyDown(event, {
        canSubmit: preview.canSubmit,
        isSubmitting: isBusy,
        onClose,
        onSubmit: submit,
      });
    },
    [preview.canSubmit, isBusy, onClose, submit],
  );

  if (!open) return null;

  return (
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-6"
      onKeyDown={handleKeyDown}
      onMouseDown={(event) => {
        // Only an empty form closes on a stray click; typed text is not thrown away.
        if (event.target === event.currentTarget && !state.text && !state.note && !state.tags) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        data-testid="quick-capture"
        role="dialog"
        aria-modal="true"
        aria-label={strings.title}
        className="dialog-surface my-auto w-full max-w-[640px]"
        style={{ background: "var(--surface-elevated)" }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {/* Header */}
          <div
            className="flex items-start justify-between gap-4 border-b px-5 py-4"
            style={{ borderColor: "var(--border)" }}
          >
            <div className="min-w-0">
              <h2
                className="m-0 text-[16px] font-medium tracking-[-0.01em]"
                style={{ color: "var(--ink)" }}
              >
                {strings.title}
              </h2>
              <p
                className="m-0 mt-1 text-[12.5px] leading-[1.5]"
                style={{ color: "var(--ink-muted)" }}
              >
                {strings.subtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost shrink-0 p-1.5"
              aria-label={strings.closeAria}
            >
              <X size={16} weight="regular" aria-hidden="true" />
            </button>
          </div>

          {/* Body */}
          <div className="flex flex-col gap-4 px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="quick-capture-input"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.inputLabel}
              </label>
              <textarea
                id="quick-capture-input"
                ref={textareaRef}
                value={state.text}
                onChange={(event) =>
                  dispatch({ type: "setText", value: event.target.value })
                }
                placeholder={strings.inputPlaceholder}
                aria-describedby="quick-capture-input-hint"
                rows={4}
                spellCheck={false}
                className="field-input w-full resize-y font-mono-code text-[13px]"
                style={{ minHeight: "96px" }}
              />
              <p
                id="quick-capture-input-hint"
                className="m-0 text-[11.5px] leading-[1.5]"
                style={{ color: "var(--ink-muted)" }}
              >
                {strings.inputHint}
              </p>
            </div>

            <fieldset className="m-0 border-0 p-0">
              <legend
                className="mb-2 text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.destinationLabel}
              </legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    { value: "library" as const, label: strings.destinationLibrary, hint: strings.destinationLibraryHint },
                    { value: "explore" as const, label: strings.destinationExplore, hint: strings.destinationExploreHint },
                  ]
                ).map((option) => {
                  const selected = state.destination === option.value;
                  return (
                    <label
                      key={option.value}
                      className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5"
                      style={{
                        borderColor: selected ? "var(--accent)" : "var(--border)",
                        background: selected ? "var(--accent-soft)" : "var(--surface-subtle)",
                      }}
                    >
                      <input
                        type="radio"
                        name="quick-capture-destination"
                        value={option.value}
                        checked={selected}
                        onChange={() =>
                          dispatch({ type: "setDestination", value: option.value })
                        }
                        className="mt-0.5"
                        style={{ accentColor: "var(--accent)" }}
                      />
                      <span className="min-w-0">
                        <span
                          className="block text-[13px] font-medium"
                          style={{ color: "var(--ink)" }}
                        >
                          {option.label}
                        </span>
                        <span
                          className="block text-[11.5px] leading-[1.5]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {option.hint}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="quick-capture-tags"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.tagsLabel}
              </label>
              <input
                id="quick-capture-tags"
                type="text"
                value={state.tags}
                onChange={(event) =>
                  dispatch({ type: "setTags", value: event.target.value })
                }
                placeholder={strings.tagsPlaceholder}
                aria-describedby="quick-capture-tags-hint"
                className="field-input w-full text-[13px]"
              />
              <p
                id="quick-capture-tags-hint"
                className="m-0 text-[11.5px] leading-[1.5]"
                style={{ color: "var(--ink-muted)" }}
              >
                {strings.tagsHint}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="quick-capture-note"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.noteLabel}
              </label>
              <textarea
                id="quick-capture-note"
                value={state.note}
                onChange={(event) =>
                  dispatch({ type: "setNote", value: event.target.value })
                }
                placeholder={strings.notePlaceholder}
                aria-describedby="quick-capture-note-hint"
                rows={2}
                maxLength={QUICK_CAPTURE_MAX_NOTE_LENGTH}
                className="field-input w-full resize-y text-[13px]"
              />
              <p
                id="quick-capture-note-hint"
                className="m-0 text-[11.5px] leading-[1.5]"
                style={{ color: "var(--ink-muted)" }}
              >
                {strings.noteHint}
              </p>
            </div>

            {/* Live preview */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <span
                  className="text-[11.5px] font-medium tracking-[0.02em]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {strings.previewLabel}
                </span>
                {preview.valid.length > 0 && (
                  <span
                    className="text-[11.5px] tabular"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {formatTemplate(strings.detected, { count: preview.valid.length })}
                  </span>
                )}
              </div>
              {preview.valid.length === 0 ? (
                <p
                  className="m-0 text-[12px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {strings.previewEmpty}
                </p>
              ) : (
                <QuickCaptureRepoChips
                  repos={preview.valid}
                  existingFullNames={existingFullNames}
                  locale={activeLocale}
                />
              )}
            </div>

            <QuickCaptureRejectionList
              rejected={preview.rejected}
              locale={activeLocale}
            />

            {errorMessage ? (
              <div
                role="alert"
                className="rounded-md border px-3 py-2 text-[12.5px]"
                style={{
                  borderColor: "var(--status-danger)",
                  background: "var(--status-danger-soft)",
                  color: "var(--status-danger)",
                }}
              >
                <span className="font-medium">{strings.errorLabel}</span>
                <span className="ml-1.5">{errorMessage}</span>
              </div>
            ) : null}
          </div>

          {/* Footer */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3.5"
            style={{ borderColor: "var(--border)" }}
          >
            <span
              className="text-[11.5px] max-sm:hidden"
              style={{ color: "var(--ink-muted)" }}
            >
              {strings.shortcutHint}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="btn-secondary px-3 py-1.5 text-[12.5px]"
              >
                {strings.cancel}
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="btn-primary px-3 py-1.5 text-[12.5px]"
              >
                {isBusy ? strings.submitting : strings.submit}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}