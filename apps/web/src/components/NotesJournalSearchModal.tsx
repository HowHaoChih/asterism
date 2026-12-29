/**
 * Notes and journal search: the personal log of every starred project, in one dialog.
 *
 * The core engine (notesJournalSearch.ts) indexes the notes and reading goals the reader
 * attached to their starred repositories and reports which ones match a query. This modal is
 * the surface for that report: it takes the query, filters it by language, tag and open
 * to-do items, and shows every hit with its matching text highlighted in place.
 *
 * It is a pure view: NotesJournalSearchHost runs the engine and hands the report over. The
 * shapes below are what the view needs, declared here so that it does not depend on the engine.
 * The five-locale copy lives here as well, so the shared message catalogue stays untouched.
 *
 * Untrusted note text is rendered as React text nodes, never as markup: the snippet is
 * rebuilt segment by segment, so a note that contains HTML shows up as text.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckSquare, MagnifyingGlass, Note, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";

/** iOS zooms the page into a field below 16px, so under a finger not even the smallest text size goes lower. */
const FILTER_SELECT =
  "field-input h-9 w-auto min-w-0 max-w-full py-0 text-[12.5px] [@media(hover:none)]:h-11 [@media(pointer:coarse)]:text-[length:max(16px,calc(16px*var(--font-scale,1)))]";

/* -------------------------------------------------------------------------- */
/* View shapes                                                                */
/* -------------------------------------------------------------------------- */

/** One piece of a snippet: either the text that matched, or the text around it. */
export interface HighlightSegmentView {
  text: string;
  matched: boolean;
}

/** One note that matched the query. */
export interface NoteSearchHitView {
  /** The repository the note belongs to, as `owner/repo`. */
  fullName: string;
  /** The repository language, when it is known. */
  language: string | null;
  /** The tags the reader put on the repository. */
  tags: readonly string[];
  note?: string;
  readingGoal?: string;
  /** When the note was last written, as an ISO string. */
  updatedAt: string | null;
  /** How well the note matched the query; null hides it, as without words there is no match. */
  score: number | null;
  /** The matched text, split into matching and surrounding pieces. */
  snippetSegments: readonly HighlightSegmentView[];
  /** How many open to-do items (`- [ ]`) the note still carries. */
  openTodoCount: number;
  /** How many finished to-do items (`- [x]`) the note carries. */
  doneTodoCount: number;
}

/** The whole report the engine hands to the modal. */
export interface NotesJournalSearchReportView {
  /** The query the report was produced for. */
  query: string;
  /** How many notes are indexed in total. */
  totalNotesIndexed: number;
  /** How many notes the query matched. */
  totalHits: number;
  /** The matching notes, best first. */
  hits: readonly NoteSearchHitView[];
  /** How many open to-do items the whole library carries. */
  totalOpenTodos: number;
  /** An optional sentence from the engine about what it found. */
  summaryText?: string;
}

/** The filter state the user is driving. */
export interface NotesJournalSearchQuery {
  /** The raw search words. */
  query: string;
  /** The language to narrow the search to, or null for every language. */
  language: string | null;
  /** The tag to narrow the search to, or null for every tag. */
  tag: string | null;
  /** Whether only notes with open to-do items are shown. */
  onlyWithOpenTodos: boolean;
}

export interface NotesJournalSearchModalProps {
  open: boolean;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** The languages present in the library; the language filter appears when this is not empty. */
  availableLanguages?: readonly string[];
  /** The tags present in the library; the tag filter appears when this is not empty. */
  availableTags?: readonly string[];
  entryByRepo?: ReadonlyMap<string, { note?: string | null; readingGoal?: string | null }>;
  /** The report the engine produced for the current query. */
  report: NotesJournalSearchReportView;
  /** Called whenever the user changes the query or one of the filters. */
  onQueryChange: (next: NotesJournalSearchQuery) => void;
  /** Optional: called when the user opens a repository from a hit. */
  onOpenRepo?: (fullName: string) => void;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

/** Every locale the modal speaks, in the order the product ships them. */
export const NOTES_JOURNAL_SEARCH_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type NotesJournalSearchLocale = (typeof NOTES_JOURNAL_SEARCH_LOCALES)[number];

export interface NotesJournalSearchCopy {
  title: string;
  subtitle: string;
  /** Accessible name of the close button. */
  close: string;
  /** Accessible name of the search field. */
  search: string;
  /** Placeholder of the search field; it teaches the phrase syntax. */
  searchPlaceholder: string;
  /** Accessible name of the button that empties the search field. */
  clearQuery: string;
  /** Visible label of the open to-do toggle. */
  onlyOpenTodos: string;
  /** Accessible name of the language filter. */
  languageFilter: string;
  /** Accessible name of the tag filter. */
  tagFilter: string;
  /** The "no filter" option of the language filter. */
  allLanguages: string;
  /** The "no filter" option of the tag filter. */
  allTags: string;
  /** How many notes are indexed. */
  indexed: (count: number) => string;
  /** How many notes matched. */
  hits: (count: number) => string;
  /** How many open to-do items the library carries. */
  openTodosTotal: (count: number) => string;
  /** Accessible name of the result list. */
  results: string;
  /** Accessible name of the button that opens a repository. */
  openRepo: (name: string) => string;
  /** The open to-do badge of a note. */
  openTodos: (count: number) => string;
  /** The finished to-do badge of a note. */
  doneTodos: (count: number) => string;
  /** Shown when a note has no language yet. */
  languageUnknown: string;
  /** The match score of a note. */
  score: (value: string) => string;
  /** Shown when the library holds no notes at all. */
  emptyNotes: string;
  /** Shown when the filters hide every note. */
  emptyResults: string;
  /** The button that drops every filter. */
  clearFilters: string;
  preview: string;
  noPreview: string;
  note: string;
  readingGoal: string;
}

const COPY: Record<NotesJournalSearchLocale, NotesJournalSearchCopy> = {
  "zh-TW": {
    title: "星標筆記全文檢索",
    subtitle: "在所有星標專案的個人筆記與研讀目標裡即時搜尋，命中片段會直接標出重點。",
    close: "關閉星標筆記全文檢索",
    search: "搜尋筆記內容",
    searchPlaceholder: "關鍵字，空白分隔多詞，用雙引號包住片語",
    clearQuery: "清空搜尋字詞",
    onlyOpenTodos: "僅顯示有未完成待辦",
    languageFilter: "語言篩選",
    tagFilter: "標籤篩選",
    allLanguages: "全部語言",
    allTags: "全部標籤",
    indexed: (count) => `已索引 ${count} 篇筆記`,
    hits: (count) => `符合 ${count} 篇筆記`,
    openTodosTotal: (count) => `未完成待辦 ${count} 則`,
    results: "筆記命中結果",
    openRepo: (name) => `開啟 ${name}`,
    openTodos: (count) => `未完成 ${count}`,
    doneTodos: (count) => `已完成 ${count}`,
    languageUnknown: "未標示語言",
    score: (value) => `相關度 ${value}`,
    emptyNotes: "你的館藏還沒有任何個人筆記，先在星標專案裡寫下一段研讀筆記吧。",
    emptyResults: "沒有符合條件的筆記，換個關鍵字或放寬篩選條件試試。",
    clearFilters: "清除篩選",
    preview: "預覽選取", noPreview: "選取一篇筆記即可在此檢視完整內容。", note: "筆記與決策備註", readingGoal: "閱讀目標",
  },
  "zh-CN": {
    title: "星标笔记全文检索",
    subtitle: "在所有星标项目的个人笔记与研读目标里即时搜索，命中片段会直接标出重点。",
    close: "关闭星标笔记全文检索",
    search: "搜索笔记内容",
    searchPlaceholder: "关键字，空格分隔多词，用双引号包住短语",
    clearQuery: "清空搜索词",
    onlyOpenTodos: "仅显示有未完成待办",
    languageFilter: "语言筛选",
    tagFilter: "标签筛选",
    allLanguages: "全部语言",
    allTags: "全部标签",
    indexed: (count) => `已索引 ${count} 篇笔记`,
    hits: (count) => `符合 ${count} 篇笔记`,
    openTodosTotal: (count) => `未完成待办 ${count} 条`,
    results: "笔记命中结果",
    openRepo: (name) => `打开 ${name}`,
    openTodos: (count) => `未完成 ${count}`,
    doneTodos: (count) => `已完成 ${count}`,
    languageUnknown: "未标注语言",
    score: (value) => `相关度 ${value}`,
    emptyNotes: "你的收藏还没有任何个人笔记，先在星标项目里写下一段研读笔记吧。",
    emptyResults: "没有符合条件的笔记，换个关键字或放宽筛选条件试试。",
    clearFilters: "清除筛选",
    preview: "预览所选", noPreview: "选择一篇笔记即可在此查看完整内容。", note: "笔记与决策备注", readingGoal: "阅读目标",
  },
  en: {
    title: "Notes and journal search",
    subtitle:
      "Search your personal notes and reading goals across every starred project; the matching text is highlighted in place.",
    close: "Close notes and journal search",
    search: "Search note content",
    searchPlaceholder:
      'Keywords, space separated for several words, wrap a phrase in double quotes like "release plan"',
    clearQuery: "Clear the search words",
    onlyOpenTodos: "Only notes with open todos",
    languageFilter: "Language filter",
    tagFilter: "Tag filter",
    allLanguages: "All languages",
    allTags: "All tags",
    indexed: (count) => `${count} ${count === 1 ? "note" : "notes"} indexed`,
    hits: (count) => `${count} ${count === 1 ? "note" : "notes"} matched`,
    openTodosTotal: (count) => `${count} open ${count === 1 ? "todo" : "todos"}`,
    results: "Matching notes",
    openRepo: (name) => `Open ${name}`,
    openTodos: (count) => `${count} open`,
    doneTodos: (count) => `${count} done`,
    languageUnknown: "No language",
    score: (value) => `score ${value}`,
    emptyNotes:
      "Your library has no personal notes yet. Write a reading note on a starred project to start the log.",
    emptyResults: "No note matches these filters. Try another keyword or widen the filters.",
    clearFilters: "Clear filters",
    preview: "Preview selection", noPreview: "Select a note to read its full text here.", note: "Notes and decision remarks", readingGoal: "Reading goal",
  },
  ja: {
    title: "スターノート全文検索",
    subtitle:
      "スターしたすべてのプロジェクトの個人メモと読書の目的をその場で検索し、一致した箇所をその場で強調表示します。",
    close: "スターノート全文検索を閉じる",
    search: "ノート本文を検索",
    searchPlaceholder: "キーワード、空白区切りで複数語、フレーズは二重引用符で囲みます",
    clearQuery: "検索語をクリア",
    onlyOpenTodos: "未完了の ToDo があるノートのみ",
    languageFilter: "言語フィルター",
    tagFilter: "タグフィルター",
    allLanguages: "すべての言語",
    allTags: "すべてのタグ",
    indexed: (count) => `${count} 件のノートを索引`,
    hits: (count) => `${count} 件のノートが一致`,
    openTodosTotal: (count) => `未完了の ToDo ${count} 件`,
    results: "ノートの検索結果",
    openRepo: (name) => `${name} を開く`,
    openTodos: (count) => `未完了 ${count}`,
    doneTodos: (count) => `完了 ${count}`,
    languageUnknown: "言語未設定",
    score: (value) => `関連度 ${value}`,
    emptyNotes:
      "ライブラリにはまだ個人メモがありません。スターしたプロジェクトに読書メモを書いて、ログを始めましょう。",
    emptyResults: "条件に合うノートはありません。別のキーワードを試すか、絞り込みを緩めてください。",
    clearFilters: "絞り込みを解除",
    preview: "選択をプレビュー", noPreview: "ノートを選択すると、ここに全文が表示されます。", note: "メモと決定時のコメント", readingGoal: "読書の目的",
  },
  ko: {
    title: "스타 노트 전문 검색",
    subtitle:
      "스타한 모든 프로젝트의 개인 노트와 독서 목표를 실시간으로 검색하고, 일치한 부분을 그대로 표시합니다.",
    close: "스타 노트 전문 검색 닫기",
    search: "노트 본문 검색",
    searchPlaceholder: "키워드, 공백으로 여러 단어, 구문은 큰따옴표로 묶으세요",
    clearQuery: "검색어 지우기",
    onlyOpenTodos: "미완료 할 일이 있는 노트만",
    languageFilter: "언어 필터",
    tagFilter: "태그 필터",
    allLanguages: "모든 언어",
    allTags: "모든 태그",
    indexed: (count) => `노트 ${count}건 색인됨`,
    hits: (count) => `노트 ${count}건 일치`,
    openTodosTotal: (count) => `미완료 할 일 ${count}건`,
    results: "노트 검색 결과",
    openRepo: (name) => `${name} 열기`,
    openTodos: (count) => `미완료 ${count}`,
    doneTodos: (count) => `완료 ${count}`,
    languageUnknown: "언어 없음",
    score: (value) => `관련도 ${value}`,
    emptyNotes:
      "라이브러리에 아직 개인 노트가 없습니다. 스타한 프로젝트에 독서 노트를 쓰면 로그가 시작됩니다.",
    emptyResults: "조건에 맞는 노트가 없습니다. 다른 키워드를 쓰거나 필터를 넓혀 보세요.",
    clearFilters: "필터 지우기",
    preview: "선택 항목 미리보기", noPreview: "노트를 선택하면 전체 내용을 여기에서 볼 수 있습니다.", note: "노트 및 결정 메모", readingGoal: "독서 목표",
  },
};

/**
 * Resolves a locale to one of the five shipped catalogues.
 *
 * An exact match wins, a regional variant falls back to its base language, and anything
 * unknown falls back to English.
 */
export function resolveNotesJournalSearchLocale(locale?: string | null): NotesJournalSearchLocale {
  if (!locale) return "en";
  const exact = NOTES_JOURNAL_SEARCH_LOCALES.find((entry) => entry === locale);
  if (exact) return exact;
  const base = locale.toLowerCase().split(/[-_]/)[0];
  const byBase = NOTES_JOURNAL_SEARCH_LOCALES.find(
    (entry) => entry.toLowerCase().split("-")[0] === base,
  );
  return byBase ?? "en";
}

/* -------------------------------------------------------------------------- */
/* Safety helpers                                                             */
/* -------------------------------------------------------------------------- */

/**
 * A GitHub repository name: an owner and a repository, nothing else.
 *
 * Path traversal, extra slashes, schemes and whitespace are rejected, so the name can never
 * become a URL or a file path by accident.
 */
const REPO_FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9-_.]{0,99}\/[A-Za-z0-9-_.]{1,100}$/;

/** True when the name can safely be treated as `owner/repo`. */
export function isSafeRepoFullName(fullName: string | null | undefined): fullName is string {
  if (!fullName || typeof fullName !== "string") return false;
  if (!REPO_FULL_NAME.test(fullName)) return false;
  const [owner, repo] = fullName.split("/");
  if (!owner || !repo) return false;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  return true;
}

/** Turns any number the engine produced into a count that is safe to print. */
export function safeJournalCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return value > 0 ? Math.floor(value) : 0;
}

/** Turns any match score into a number that is safe to print. */
export function safeJournalScore(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0";
  if (value < 0) return "0";
  return String(Math.round(value * 100) / 100);
}

function repoKeyForView(name: string): string {
  return name.trim().toLowerCase();
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

export function NotesJournalSearchModal({
  open,
  locale,
  availableLanguages,
  availableTags,
  entryByRepo,
  report,
  onQueryChange,
  onOpenRepo,
  onClose,
}: NotesJournalSearchModalProps) {
  if (!open) return null;
  // Every opening starts from the report the host handed over.
  return (
    <NotesJournalSearchPanel
      key="notes-journal-search-panel"
      locale={locale}
      availableLanguages={availableLanguages}
      availableTags={availableTags}
      entryByRepo={entryByRepo}
      report={report}
      onQueryChange={onQueryChange}
      onOpenRepo={onOpenRepo}
      onClose={onClose}
    />
  );
}

function NotesJournalSearchPanel({
  locale,
  availableLanguages,
  availableTags,
  entryByRepo,
  report,
  onQueryChange,
  onOpenRepo,
  onClose,
}: Omit<NotesJournalSearchModalProps, "open">) {
  const activeLocale = resolveNotesJournalSearchLocale(locale);
  const t = COPY[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusSearch = () => inputRef.current?.focus({ preventScroll: true });

  // Declared after useDialogFocus: the hook has to record the opener before focus moves.
  useEffect(focusSearch, []);

  const [query, setQuery] = useState<string>(report?.query ?? "");
  const [language, setLanguage] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [onlyWithOpenTodos, setOnlyWithOpenTodos] = useState(false);
  const [selectedRepoKey, setSelectedRepoKey] = useState<string | null>(null);

  // The host owns the report: when it hands a different query over, the field follows.
  useEffect(() => {
    const next = report?.query ?? "";
    setQuery((current) => (current === next ? current : next));
  }, [report?.query]);

  const languageList: readonly string[] = Array.isArray(availableLanguages)
    ? availableLanguages
    : [];
  const tagList: readonly string[] = Array.isArray(availableTags) ? availableTags : [];
  const languages = languageList.filter((entry) => typeof entry === "string" && entry.length > 0);
  const tags = tagList.filter((entry) => typeof entry === "string" && entry.length > 0);

  const change = useCallback(
    (patch: Partial<NotesJournalSearchQuery>): void => {
      const next: NotesJournalSearchQuery = {
        query,
        language,
        tag,
        onlyWithOpenTodos,
        ...patch,
      };
      setQuery(next.query);
      setLanguage(next.language);
      setTag(next.tag);
      setOnlyWithOpenTodos(next.onlyWithOpenTodos);
      onQueryChange(next);
    },
    [language, onQueryChange, onlyWithOpenTodos, query, tag],
  );

  const clearFilters = useCallback((): void => {
    const next: NotesJournalSearchQuery = {
      query: "",
      language: null,
      tag: null,
      onlyWithOpenTodos: false,
    };
    setQuery(next.query);
    setLanguage(next.language);
    setTag(next.tag);
    setOnlyWithOpenTodos(next.onlyWithOpenTodos);
    onQueryChange(next);
    // The pressed button disappears together with the filters.
    focusSearch();
  }, [onQueryChange]);

  const hits: readonly NoteSearchHitView[] = Array.isArray(report?.hits) ? report.hits : [];
  const indexedCount = safeJournalCount(report?.totalNotesIndexed);
  const hitCount = safeJournalCount(report?.totalHits);
  const openTodoTotal = safeJournalCount(report?.totalOpenTodos);
  const filtersActive =
    query.trim().length > 0 || language !== null || tag !== null || onlyWithOpenTodos;
  const selectedHit = hits.find((hit) => repoKeyForView(hit.fullName) === selectedRepoKey) ?? hits[0] ?? null;
  const selectedKey = selectedHit ? repoKeyForView(selectedHit.fullName) : null;
  const selectedEntry = selectedKey ? entryByRepo?.get(selectedKey) : undefined;
  useEffect(() => {
    if (selectedKey !== selectedRepoKey) setSelectedRepoKey(selectedKey);
  }, [selectedKey, selectedRepoKey]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" lang={activeLocale}>
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        data-testid="notes-journal-search-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[680px] flex-col overflow-hidden"
        style={{ maxWidth: typeof window !== "undefined" && window.innerWidth >= 1280 ? "min(96vw, 1800px)" : undefined }}
      >
        <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-0 border-b border-solid border-[var(--divider)] px-4 py-2 sm:px-6">
          <h2
            id={`${id}-title`}
            data-testid="notes-journal-search-title"
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            data-testid="notes-journal-search-close"
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5 min-[1280px]:grid min-[1280px]:grid-cols-[minmax(360px,0.8fr)_minmax(0,1.2fr)] min-[1280px]:gap-6">
        <section className="min-w-0">
          <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">{t.subtitle}</p>

          <div className="mt-3 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={`${id}-query`} className="sr-only">
                {t.search}
              </label>
              <div className="relative min-w-0 flex-1 basis-[220px]">
                <MagnifyingGlass
                  size={15}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
                />
                <input
                  ref={inputRef}
                  id={`${id}-query`}
                  data-testid="notes-journal-search-query"
                  type="search"
                  value={query}
                  onChange={(event) => change({ query: event.target.value })}
                  placeholder={t.searchPlaceholder}
                  aria-label={t.search}
                  className="field-input w-full max-w-full pl-8"
                />
              </div>
              <button
                type="button"
                data-testid="notes-journal-search-clear-query"
                onClick={() => {
                  change({ query: "" });
                  // The button is disabled from now on and cannot keep the focus.
                  focusSearch();
                }}
                disabled={query.length === 0}
                aria-label={t.clearQuery}
                title={t.clearQuery}
                className="btn-ghost h-9 shrink-0 max-w-full [@media(hover:none)]:h-11"
                style={{ fontSize: 12.5 }}
              >
                {t.clearQuery}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="notes-journal-search-only-open-todos"
                onClick={() => change({ onlyWithOpenTodos: !onlyWithOpenTodos })}
                aria-pressed={onlyWithOpenTodos}
                className="btn-secondary h-9 max-w-full [@media(hover:none)]:h-11"
                style={{ fontSize: 12.5 }}
              >
                <CheckSquare size={14} aria-hidden="true" />
                <span className="min-w-0 truncate">{t.onlyOpenTodos}</span>
              </button>

              {languages.length > 0 ? (
                <div className="flex min-w-0 max-w-full items-center gap-2">
                  <label
                    id={`${id}-language-label`}
                    htmlFor={`${id}-language`}
                    className="shrink-0 text-[12.5px] text-[var(--ink-secondary)]"
                  >
                    {t.languageFilter}
                  </label>
                  <select
                    id={`${id}-language`}
                    data-testid="notes-journal-search-language"
                    value={language ?? ""}
                    onChange={(event) =>
                      change({ language: event.target.value === "" ? null : event.target.value })
                    }
                    aria-labelledby={`${id}-language-label`}
                    className={FILTER_SELECT}
                  >
                    <option value="">{t.allLanguages}</option>
                    {languages.map((entry) => (
                      <option key={entry} value={entry}>
                        {entry}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {tags.length > 0 ? (
                <div className="flex min-w-0 max-w-full items-center gap-2">
                  <label
                    id={`${id}-tag-label`}
                    htmlFor={`${id}-tag`}
                    className="shrink-0 text-[12.5px] text-[var(--ink-secondary)]"
                  >
                    {t.tagFilter}
                  </label>
                  <select
                    id={`${id}-tag`}
                    data-testid="notes-journal-search-tag"
                    value={tag ?? ""}
                    onChange={(event) => change({ tag: event.target.value === "" ? null : event.target.value })}
                    aria-labelledby={`${id}-tag-label`}
                    className={FILTER_SELECT}
                  >
                    <option value="">{t.allTags}</option>
                    {tags.map((entry) => (
                      <option key={entry} value={entry}>
                        {entry}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          </div>

          <div
            role="status"
            data-testid="notes-journal-search-kpis"
            className="tabular mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-[var(--ink-secondary)]"
          >
            <span data-testid="notes-journal-search-kpi-indexed">{t.indexed(indexedCount)}</span>
            <span data-testid="notes-journal-search-kpi-hits">{t.hits(hitCount)}</span>
            <span data-testid="notes-journal-search-kpi-open-todos">
              {t.openTodosTotal(openTodoTotal)}
            </span>
          </div>

          {report?.summaryText ? (
            <p
              data-testid="notes-journal-search-summary"
              className="m-0 mt-1 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]"
            >
              {report.summaryText}
            </p>
          ) : null}

          {indexedCount === 0 ? (
            <div data-testid="notes-journal-search-empty-notes" className="mt-4">
              <p className="m-0 flex items-start gap-2 text-[13px] leading-[1.6] text-[var(--ink-muted)]">
                <Note size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{t.emptyNotes}</span>
              </p>
              <button
                type="button"
                onClick={clearFilters}
                data-testid="notes-journal-search-clear-filters-empty-notes"
                className="btn-secondary mt-2 h-8 [@media(hover:none)]:h-11"
              >
                {t.clearFilters}
              </button>
            </div>
          ) : hits.length === 0 ? (
            <div data-testid="notes-journal-search-empty-results" className="mt-4">
              <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-muted)]">{t.emptyResults}</p>
              <button
                type="button"
                onClick={clearFilters}
                data-testid="notes-journal-search-clear-filters"
                className="btn-secondary mt-2 h-8 [@media(hover:none)]:h-11"
              >
                {t.clearFilters}
              </button>
            </div>
          ) : (
            <ul
              data-testid="notes-journal-search-list"
              aria-label={t.results}
              className="m-0 mt-3 flex list-none flex-col gap-2 p-0"
            >
              {hits.map((hit, index) => {
                const safeName = isSafeRepoFullName(hit?.fullName);
                const segments = Array.isArray(hit?.snippetSegments) ? hit.snippetSegments : [];
                const openTodos = safeJournalCount(hit?.openTodoCount);
                const doneTodos = safeJournalCount(hit?.doneTodoCount);
                const hitTags = Array.isArray(hit?.tags) ? hit.tags : [];
                return (
                  <li
                    key={`${hit?.fullName ?? "note"}-${index}`}
                    data-testid={`notes-journal-search-hit-${index}`}
                    className={`card-surface flex min-w-0 flex-col gap-1.5 p-3 ${selectedKey === repoKeyForView(hit.fullName) ? "ring-1 ring-[var(--accent)]" : ""}`}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {safeName ? (
                        <span className="min-w-0 font-mono-code text-[13px] text-[var(--ink)] [overflow-wrap:anywhere]">
                          {hit.fullName}
                        </span>
                      ) : (
                        <span
                          data-testid={`notes-journal-search-repo-text-${index}`}
                          className="min-w-0 font-mono-code text-[13px] text-[var(--ink)] [overflow-wrap:anywhere]"
                        >
                          {hit?.fullName ?? ""}
                        </span>
                      )}
                      <span
                        data-testid={`notes-journal-search-language-${index}`}
                        className="badge-subtle shrink-0"
                      >
                        {hit?.language ?? t.languageUnknown}
                      </span>
                      {hitTags.map((tagName, tagIndex) => (
                        <span
                          key={`${tagName}-${tagIndex}`}
                          data-testid={`notes-journal-search-tag-${index}-${tagIndex}`}
                          className="badge-subtle max-w-full whitespace-normal [overflow-wrap:anywhere]"
                        >
                          {tagName}
                        </span>
                      ))}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button type="button" data-testid={`notes-journal-search-preview-${index}`} aria-pressed={selectedKey === repoKeyForView(hit.fullName)} onClick={() => setSelectedRepoKey(repoKeyForView(hit.fullName))} className="btn-secondary h-8 [@media(hover:none)]:h-11">{t.preview}</button>
                      {safeName ? <button type="button" data-testid={`notes-journal-search-open-repo-${index}`} onClick={() => onOpenRepo?.(hit.fullName)} aria-label={t.openRepo(hit.fullName)} className="btn-ghost h-8 max-w-full [@media(hover:none)]:h-11">{hit.fullName}</button> : null}
                    </div>

                    <p
                      data-testid={`notes-journal-search-snippet-${index}`}
                      className="m-0 min-w-0 text-[13px] leading-[1.6] text-[var(--ink-secondary)] [overflow-wrap:anywhere]"
                    >
                      {segments.map((segment, segmentIndex) =>
                        segment?.matched ? (
                          <mark
                            key={segmentIndex}
                            data-testid={`notes-journal-search-mark-${index}-${segmentIndex}`}
                            className="rounded-[3px] bg-[var(--accent-soft)] px-0.5 text-[var(--ink)]"
                          >
                            {segment.text ?? ""}
                          </mark>
                        ) : (
                          <span
                            key={segmentIndex}
                            data-testid={`notes-journal-search-span-${index}-${segmentIndex}`}
                          >
                            {segment?.text ?? ""}
                          </span>
                        ),
                      )}
                    </p>

                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        data-testid={`notes-journal-search-open-todos-${index}`}
                        className="badge-subtle shrink-0"
                      >
                        {t.openTodos(openTodos)}
                      </span>
                      <span
                        data-testid={`notes-journal-search-done-todos-${index}`}
                        className="badge-subtle shrink-0"
                      >
                        {t.doneTodos(doneTodos)}
                      </span>
                      {hit?.score === null ? null : (
                        <span
                          data-testid={`notes-journal-search-score-${index}`}
                          className="text-[11.5px] text-[var(--ink-muted)]"
                        >
                          {t.score(safeJournalScore(hit?.score))}
                        </span>
                      )}
                      {hit?.updatedAt ? (
                        <span
                          data-testid={`notes-journal-search-updated-${index}`}
                          className="text-[11.5px] text-[var(--ink-muted)]"
                        >
                          {hit.updatedAt}
                        </span>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {filtersActive && hits.length > 0 ? (
            <button
              type="button"
              onClick={clearFilters}
              data-testid="notes-journal-search-clear-filters-inline"
              className="btn-ghost mt-3 h-7 [@media(hover:none)]:h-11"
            >
              {t.clearFilters}
            </button>
          ) : null}
        </section>
        <aside data-testid="notes-journal-search-preview-panel" aria-live="polite" className="mt-5 min-w-0 rounded-lg border border-solid border-[var(--divider)] p-4 min-[1280px]:mt-0 min-[1280px]:overflow-y-auto">
          {selectedHit && selectedEntry ? <article className="mx-auto w-full max-w-[72ch] min-w-0 [overflow-wrap:anywhere]">
            <h3 className="m-0 font-mono-code text-[15px] font-semibold text-[var(--ink)]">{selectedHit.fullName}</h3>
            {selectedEntry.note?.trim() ? <section className="mt-4"><h4 className="m-0 text-[12px] font-semibold text-[var(--ink-secondary)]">{t.note}</h4><p data-testid="notes-journal-search-full-note" className="m-0 mt-1 whitespace-pre-wrap text-[13px] leading-[1.75] text-[var(--ink)] [overflow-wrap:anywhere]">{selectedEntry.note}</p></section> : null}
            {selectedEntry.readingGoal?.trim() ? <section className="mt-4"><h4 className="m-0 text-[12px] font-semibold text-[var(--ink-secondary)]">{t.readingGoal}</h4><p data-testid="notes-journal-search-full-goal" className="m-0 mt-1 whitespace-pre-wrap text-[13px] leading-[1.75] text-[var(--ink)] [overflow-wrap:anywhere]">{selectedEntry.readingGoal}</p></section> : null}
          </article> : <p data-testid="notes-journal-search-preview-empty" className="m-0 text-[13px] leading-[1.6] text-[var(--ink-muted)]">{t.noPreview}</p>}
        </aside>
        </div>
      </div>
    </div>,
    document.body,
  );
}
