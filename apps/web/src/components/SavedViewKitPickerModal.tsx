/**
 * Saved view kit picker: the marketplace of smart saved-view templates.
 *
 * The core engine (savedViewTemplates.ts) scores every template against the user's own
 * starred library and reports which ones would actually hit. This modal is the surface for
 * that report: it shows the curated picks for this library ("hide the gems under 1.5k stars",
 * "stale and archived audit", "not filed yet"), lets the user narrow the list by category or
 * by typing, and hands the chosen templates back to the host as Saved Views.
 *
 * It is a pure view. The shapes below mirror the core module one to one but are declared
 * here on purpose, so the web bundle never depends on an engine that has not landed yet.
 * The five-locale copy lives here as well, so the shared message catalogue stays untouched.
 */
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle, MagnifyingGlass, Sparkle, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";

/* -------------------------------------------------------------------------- */
/* View shapes                                                                */
/* -------------------------------------------------------------------------- */

/** What a template is for. Mirrors the core module one to one. */
export type SavedViewKitCategory = "workflow" | "domain" | "maintenance";

/** A single template, without any of the numbers the engine computed for it. */
export interface SavedViewKitDefinitionView {
  id: string;
  category: SavedViewKitCategory;
  /** The search syntax the template runs, for example stars:<1500 topic:ai. */
  query: string;
  recommendedTags: readonly string[];
  title: string;
  description: string;
}

/** A template plus what it would do to this particular library. */
export interface SavedViewKitPreviewView {
  kit: SavedViewKitDefinitionView;
  /** How many starred repositories the template would match. */
  matchedCount: number;
  /** A few examples of what it would catch. */
  sampleRepoFullNames: readonly string[];
  /** Whether the template is already installed as a Saved View. */
  alreadyInstalled: boolean;
  /** How relevant the template looks for this library, usually 0..1. */
  relevanceScore: number;
}

/** The whole report the engine hands to the modal. */
export interface SavedViewRecommendationsReportView {
  totalRepos: number;
  previews: readonly SavedViewKitPreviewView[];
  topRecommended: readonly SavedViewKitPreviewView[];
  summaryText?: string;
}

export interface SavedViewKitPickerModalProps {
  open: boolean;
  /** Unknown locales fall back to English. */
  locale?: string;
  report: SavedViewRecommendationsReportView;
  /**
   * Called when the user adds one template to their Saved Views. Return false when it could
   * not be added; the template then stays available.
   */
  onInstallKit: (kit: SavedViewKitDefinitionView) => boolean | void;
  /**
   * Optional: called when the user installs the recommended templates in one go. Return the
   * ids that were added when that may not be all of them.
   */
  onInstallBatch?: (kits: readonly SavedViewKitDefinitionView[]) => readonly string[] | void;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

/** Every locale the picker speaks, in the order the product ships them. */
export const SAVED_VIEW_KIT_PICKER_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type SavedViewKitPickerLocale = (typeof SAVED_VIEW_KIT_PICKER_LOCALES)[number];

/** The category that means "no filter". */
export type SavedViewKitCategoryFilter = "all" | SavedViewKitCategory;

/** The four capsules, in display order. */
export const SAVED_VIEW_KIT_FILTERS: readonly SavedViewKitCategoryFilter[] = [
  "all",
  "workflow",
  "domain",
  "maintenance",
];

export interface SavedViewKitPickerCopy {
  title: string;
  subtitle: string;
  /** Accessible name of the close button. */
  close: string;
  /** Accessible name of the category row. */
  filters: string;
  /** Visible label of the "no filter" capsule. */
  all: string;
  /** Accessible name of the "no filter" capsule. */
  allCategories: string;
  categories: Record<SavedViewKitCategory, string>;
  /** Accessible name of the search field. */
  search: string;
  searchPlaceholder: string;
  /** The curated picks for this library. */
  recommended: string;
  installRecommended: string;
  /** Accessible name of the batch install button, which repeats the visible label. */
  installRecommendedLabel: (count: number) => string;
  /** How many templates the list shows right now. */
  resultCount: (count: number) => string;
  /** How many starred repositories a template would match. */
  matched: (count: number) => string;
  /** How relevant a template looks for this library. */
  relevance: (percent: number) => string;
  /** The examples of what a template would catch. */
  samples: string;
  install: string;
  installed: string;
  /** Accessible name of the install button, which repeats the visible label. */
  installLabel: (title: string) => string;
  /** Accessible name of the disabled installed badge, which repeats the visible label. */
  installedLabel: (title: string) => string;
  /** No template was handed to the picker at all. */
  empty: string;
  /** The search or the category filter hid every template. */
  noMatch: string;
  clearFilters: string;
  /** How many starred repositories were analysed. */
  collection: (count: number) => string;
  /** The library is still empty, so there is nothing to recommend yet. */
  emptyCollection: string;
}

const COPY: Record<SavedViewKitPickerLocale, SavedViewKitPickerCopy> = {
  "zh-TW": {
    title: "智慧檢視範本市集",
    subtitle: "依你的星標館藏挑出高命中檢視，一鍵加入成檢視。",
    close: "關閉智慧檢視範本市集",
    filters: "範本分類",
    all: "全部",
    allCategories: "全部分類",
    categories: { workflow: "工作流程", domain: "領域主題", maintenance: "維護整理" },
    search: "搜尋範本",
    searchPlaceholder: "依名稱、說明或語法搜尋",
    recommended: "為你推薦",
    installRecommended: "一鍵安裝推薦檢視",
    installRecommendedLabel: (count) => `一鍵安裝推薦檢視（${count} 個）`,
    resultCount: (count) => `${count} 個範本`,
    matched: (count) => `命中 ${count} 個專案`,
    relevance: (percent) => `相關度 ${percent}%`,
    samples: "代表專案",
    install: "加入檢視",
    installed: "已加入",
    installLabel: (title) => `加入檢視：${title}`,
    installedLabel: (title) => `已加入：${title}`,
    empty: "目前沒有可用的檢視範本。",
    noMatch: "尚無符合範本，換個關鍵字或清空篩選試試。",
    clearFilters: "清空篩選",
    collection: (count) => `館藏共 ${count} 個專案`,
    emptyCollection: "館藏還是空的，先收藏幾個專案就會出現專屬推薦。",
  },
  "zh-CN": {
    title: "智慧检视范本市集",
    subtitle: "按你的收藏挑出高命中检视，一键加入为检视。",
    close: "关闭智慧检视范本市集",
    filters: "范本分类",
    all: "全部",
    allCategories: "全部分类",
    categories: { workflow: "工作流程", domain: "领域主题", maintenance: "维护整理" },
    search: "搜索范本",
    searchPlaceholder: "按名称、说明或语法搜索",
    recommended: "为你推荐",
    installRecommended: "一键安装推荐检视",
    installRecommendedLabel: (count) => `一键安装推荐检视（${count} 个）`,
    resultCount: (count) => `${count} 个范本`,
    matched: (count) => `命中 ${count} 个项目`,
    relevance: (percent) => `相关度 ${percent}%`,
    samples: "代表项目",
    install: "加入检视",
    installed: "已加入",
    installLabel: (title) => `加入检视：${title}`,
    installedLabel: (title) => `已加入：${title}`,
    empty: "目前没有可用的检视范本。",
    noMatch: "尚无符合范本，换个关键字或清空筛选试试。",
    clearFilters: "清空筛选",
    collection: (count) => `收藏共 ${count} 个项目`,
    emptyCollection: "收藏还是空的，先收藏几个项目就会出现专属推荐。",
  },
  en: {
    title: "Smart saved-view kits",
    subtitle: "Templates that actually match your starred library, ready to install as views.",
    close: "Close the saved-view kit picker",
    filters: "Kit categories",
    all: "All",
    allCategories: "All categories",
    categories: { workflow: "Workflow", domain: "Domain", maintenance: "Maintenance" },
    search: "Search kits",
    searchPlaceholder: "Search by title, description or syntax",
    recommended: "Recommended for you",
    installRecommended: "Install recommended views",
    installRecommendedLabel: (count) => `Install recommended views (${count})`,
    resultCount: (count) => `${count} ${count === 1 ? "kit" : "kits"}`,
    matched: (count) => `${count} ${count === 1 ? "match" : "matches"}`,
    relevance: (percent) => `${percent}% relevant`,
    samples: "Examples",
    install: "Add view",
    installed: "Added",
    installLabel: (title) => `Add view: ${title}`,
    installedLabel: (title) => `Added: ${title}`,
    empty: "There are no saved-view kits available right now.",
    noMatch: "No kit matches that search yet. Try another keyword or clear the filters.",
    clearFilters: "Clear filters",
    collection: (count) =>
      `${count} starred ${count === 1 ? "repository" : "repositories"}`,
    emptyCollection:
      "Your library is still empty. Star a few repositories and the picks will show up here.",
  },
  ja: {
    title: "スマート保存ビューのキット",
    subtitle: "スターしたライブラリに実際に効くテンプレートを、ビューとしてすぐ追加できます。",
    close: "スマート保存ビューのキットを閉じる",
    filters: "キットのカテゴリ",
    all: "すべて",
    allCategories: "すべてのカテゴリ",
    categories: { workflow: "ワークフロー", domain: "テーマ", maintenance: "メンテナンス" },
    search: "キットを検索",
    searchPlaceholder: "タイトル、説明、構文で検索",
    recommended: "あなたへのおすすめ",
    installRecommended: "おすすめビューをまとめて追加",
    installRecommendedLabel: (count) => `おすすめビューをまとめて追加（${count} 件）`,
    resultCount: (count) => `キット ${count} 件`,
    matched: (count) => `${count} 件に一致`,
    relevance: (percent) => `関連度 ${percent}%`,
    samples: "例",
    install: "ビューに追加",
    installed: "追加済み",
    installLabel: (title) => `ビューに追加：${title}`,
    installedLabel: (title) => `追加済み：${title}`,
    empty: "利用できる保存ビューのキットはありません。",
    noMatch: "条件に一致するキットはありません。別のキーワードを試すか、絞り込みを解除してください。",
    clearFilters: "絞り込みを解除",
    collection: (count) => `ライブラリに ${count} 件のスター`,
    emptyCollection: "ライブラリはまだ空です。いくつかスターするとおすすめが表示されます。",
  },
  ko: {
    title: "스마트 저장 뷰 키트",
    subtitle: "내 스타 저장소에 실제로 맞는 템플릿을 뷰로 바로 추가하세요.",
    close: "스마트 저장 뷰 키트 닫기",
    filters: "키트 분류",
    all: "전체",
    allCategories: "전체 분류",
    categories: { workflow: "워크플로", domain: "주제", maintenance: "정리" },
    search: "키트 검색",
    searchPlaceholder: "이름, 설명 또는 구문으로 검색",
    recommended: "추천 키트",
    installRecommended: "추천 뷰 한 번에 추가",
    installRecommendedLabel: (count) => `추천 뷰 한 번에 추가(${count}개)`,
    resultCount: (count) => `키트 ${count}개`,
    matched: (count) => `${count}개 일치`,
    relevance: (percent) => `관련도 ${percent}%`,
    samples: "예시",
    install: "뷰에 추가",
    installed: "추가됨",
    installLabel: (title) => `뷰에 추가: ${title}`,
    installedLabel: (title) => `추가됨: ${title}`,
    empty: "사용할 수 있는 저장 뷰 키트가 없습니다.",
    noMatch: "조건에 맞는 키트가 없습니다. 다른 키워드를 쓰거나 필터를 지워 보세요.",
    clearFilters: "필터 지우기",
    collection: (count) => `라이브러리에 ${count}개의 스타`,
    emptyCollection: "라이브러리가 아직 비어 있습니다. 몇 개를 스타하면 추천이 나타납니다.",
  },
};

/**
 * Resolves a locale to one of the five shipped catalogues.
 *
 * An exact match wins, a regional variant falls back to its base language, and anything
 * unknown falls back to English.
 */
export function resolveSavedViewKitPickerLocale(locale?: string): SavedViewKitPickerLocale {
  if (!locale) return "en";
  const exact = SAVED_VIEW_KIT_PICKER_LOCALES.find((entry) => entry === locale);
  if (exact) return exact;
  const base = locale.toLowerCase().split(/[-_]/)[0];
  const byBase = SAVED_VIEW_KIT_PICKER_LOCALES.find(
    (entry) => entry.toLowerCase().split("-")[0] === base,
  );
  return byBase ?? "en";
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** Turns any number the engine produced into a count that is safe to print. */
export function safeKitCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return value > 0 ? Math.floor(value) : 0;
}

/** Turns any relevance score into a percentage between 0 and 100. */
export function safeKitRelevancePercent(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 100;
  return Math.round(value * 100);
}

/**
 * Whether a template matches what the user typed.
 *
 * The title, the description, the query syntax and the recommended tags are all searched,
 * case-insensitively, so a user can paste half of a query and still find the kit.
 */
export function kitMatchesQuery(preview: SavedViewKitPreviewView, needle: string): boolean {
  const needleText = needle.trim().toLowerCase();
  if (!needleText) return true;
  const kit = preview?.kit;
  if (!kit) return false;
  const haystack = [
    kit.title,
    kit.description,
    kit.query,
    ...(Array.isArray(kit.recommendedTags) ? kit.recommendedTags : []),
  ]
    .map((part) => String(part ?? ""))
    .join(" ")
    .toLowerCase();
  return haystack.includes(needleText);
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

export function SavedViewKitPickerModal({
  open,
  locale,
  report,
  onInstallKit,
  onInstallBatch,
  onClose,
}: SavedViewKitPickerModalProps) {
  if (!open) return null;
  // A fresh report starts from a clean filter, so the picker never shows a stale category.
  return (
    <SavedViewKitPickerPanel
      locale={locale}
      report={report}
      onInstallKit={onInstallKit}
      onInstallBatch={onInstallBatch}
      onClose={onClose}
    />
  );
}

function SavedViewKitPickerPanel({
  locale,
  report,
  onInstallKit,
  onInstallBatch,
  onClose,
}: Omit<SavedViewKitPickerModalProps, "open">) {
  const activeLocale = resolveSavedViewKitPickerLocale(locale);
  const t = COPY[activeLocale];
  const id = useId();
  const [category, setCategory] = useState<SavedViewKitCategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [installedIds, setInstalledIds] = useState<ReadonlySet<string>>(() => new Set<string>());
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  const previews: readonly SavedViewKitPreviewView[] = Array.isArray(report?.previews)
    ? report.previews
    : [];
  const recommended: readonly SavedViewKitPreviewView[] = Array.isArray(report?.topRecommended)
    ? report.topRecommended
    : [];
  const totalRepos = safeKitCount(report?.totalRepos);

  const isInstalled = (preview: SavedViewKitPreviewView): boolean =>
    Boolean(preview?.alreadyInstalled) || installedIds.has(preview?.kit?.id ?? "");

  const visible = previews.filter((preview) => {
    if (category !== "all" && preview?.kit?.category !== category) return false;
    return kitMatchesQuery(preview, query);
  });

  const pendingRecommended = recommended.filter((preview) => !isInstalled(preview));
  const filtersActive = category !== "all" || query.trim().length > 0;

  const handleInstall = (preview: SavedViewKitPreviewView) => {
    if (!preview?.kit || isInstalled(preview)) return;
    if (onInstallKit(preview.kit) === false) return;
    setInstalledIds((previous) => new Set(previous).add(preview.kit.id));
  };

  const handleInstallRecommended = () => {
    if (pendingRecommended.length === 0) return;
    const kits = pendingRecommended.map((preview) => preview.kit);
    const added = onInstallBatch
      ? (onInstallBatch(kits) ?? kits.map((kit) => kit.id))
      : // Without a batch handler the host still wants every kit, one call at a time.
        kits.filter((kit) => onInstallKit(kit) !== false).map((kit) => kit.id);
    setInstalledIds((previous) => new Set([...previous, ...added]));
  };

  const clearFilters = () => {
    setCategory("all");
    setQuery("");
  };

  const countFor = (filter: SavedViewKitCategoryFilter): number => {
    if (filter === "all") return previews.length;
    return previews.filter((preview) => preview?.kit?.category === filter).length;
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" lang={activeLocale}>
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        data-testid="saved-view-kit-picker-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[620px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-title`}
            data-testid="saved-view-kit-picker-title"
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            data-testid="saved-view-kit-picker-close"
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">{t.subtitle}</p>
          <p
            data-testid="saved-view-kit-picker-collection"
            className="m-0 mt-1 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]"
          >
            {t.collection(totalRepos)}
          </p>
          {report?.summaryText ? (
            <p
              data-testid="saved-view-kit-picker-summary"
              className="m-0 mt-1 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]"
            >
              {report.summaryText}
            </p>
          ) : null}
          {totalRepos === 0 ? (
            <p
              data-testid="saved-view-kit-picker-empty-collection"
              className="m-0 mt-2 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]"
            >
              {t.emptyCollection}
            </p>
          ) : null}

          {recommended.length > 0 ? (
            <section
              aria-labelledby={`${id}-recommended`}
              data-testid="saved-view-kit-picker-recommended"
              className="callout-starlight mt-4"
            >
              <h3 id={`${id}-recommended`} className="heading-section m-0 flex items-center gap-1.5">
                <Sparkle size={15} aria-hidden="true" />
                {t.recommended}
              </h3>
              <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                {recommended.map((preview) => (
                  <li
                    key={preview.kit.id}
                    data-testid={`saved-view-kit-picker-recommended-${preview.kit.id}`}
                    className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1"
                  >
                    <span className="min-w-0 text-[13px] leading-[1.5] text-[var(--ink)] [overflow-wrap:anywhere]">
                      {preview.kit.title}
                    </span>
                    <span className="badge-subtle shrink-0">
                      {t.matched(safeKitCount(preview.matchedCount))}
                    </span>
                    {isInstalled(preview) ? (
                      <span className="badge-subtle shrink-0">{t.installed}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={handleInstallRecommended}
                disabled={pendingRecommended.length === 0}
                data-testid="saved-view-kit-picker-install-recommended"
                aria-label={t.installRecommendedLabel(pendingRecommended.length)}
                className="btn-primary mt-3 h-8 w-full max-w-full sm:w-auto [@media(hover:none)]:h-11"
              >
                <CheckCircle size={15} aria-hidden="true" />
                {t.installRecommended}
              </button>
            </section>
          ) : null}

          <div className="mt-4">
            <div
              role="group"
              aria-label={t.filters}
              data-testid="saved-view-kit-picker-filters"
              className="flex flex-wrap gap-1.5"
            >
              {SAVED_VIEW_KIT_FILTERS.map((filter) => {
                const active = filter === category;
                return (
                  <button
                    key={filter}
                    type="button"
                    data-testid={`saved-view-kit-picker-filter-${filter}`}
                    aria-pressed={active}
                    onClick={() => setCategory(filter)}
                    className="btn-ghost h-7 [@media(hover:none)]:h-11"
                    style={{
                      padding: "0 10px",
                      fontSize: 12,
                      borderColor: active ? "var(--accent)" : "var(--border-strong)",
                      ...(active ? { background: "var(--accent-soft)", color: "var(--ink)" } : null),
                    }}
                  >
                    <span>{filter === "all" ? t.all : t.categories[filter]}</span>{" "}
                    <span className="tabular">{countFor(filter)}</span>
                  </button>
                );
              })}
            </div>

            <label htmlFor={`${id}-search`} className="sr-only">
              {t.search}
            </label>
            <div className="relative mt-2">
              <MagnifyingGlass
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
              />
              <input
                id={`${id}-search`}
                data-testid="saved-view-kit-picker-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t.searchPlaceholder}
                aria-label={t.search}
                className="field-input w-full max-w-full pl-8"
              />
            </div>
            <p
              data-testid="saved-view-kit-picker-result-count"
              className="m-0 mt-2 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
            >
              {t.resultCount(visible.length)}
            </p>
          </div>

          {previews.length === 0 ? (
            <p
              data-testid="saved-view-kit-picker-empty"
              className="m-0 mt-4 text-[13px] leading-[1.6] text-[var(--ink-muted)]"
            >
              {t.empty}
            </p>
          ) : visible.length === 0 ? (
            <div data-testid="saved-view-kit-picker-no-match" className="mt-4">
              <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-muted)]">{t.noMatch}</p>
              <button
                type="button"
                onClick={clearFilters}
                data-testid="saved-view-kit-picker-clear-filters"
                className="btn-secondary mt-2 h-8 [@media(hover:none)]:h-11"
              >
                {t.clearFilters}
              </button>
            </div>
          ) : (
            <ul
              data-testid="saved-view-kit-picker-list"
              className="m-0 mt-3 flex list-none flex-col gap-2 p-0"
            >
              {visible.map((preview) => {
                const kit = preview.kit;
                const matched = safeKitCount(preview.matchedCount);
                const samples = Array.isArray(preview.sampleRepoFullNames)
                  ? preview.sampleRepoFullNames.slice(0, 3)
                  : [];
                const installed = isInstalled(preview);
                const relevance = safeKitRelevancePercent(preview.relevanceScore);
                return (
                  <li
                    key={kit.id}
                    data-testid={`saved-view-kit-picker-card-${kit.id}`}
                    data-category={kit.category}
                    className="card-surface flex min-w-0 flex-col gap-1.5 p-3"
                  >
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                      <h4 className="m-0 min-w-0 text-[13.5px] font-semibold leading-[1.5] text-[var(--ink)] [overflow-wrap:anywhere]">
                        {kit.title}
                      </h4>
                      <span
                        data-testid={`saved-view-kit-picker-category-${kit.id}`}
                        className="badge-subtle shrink-0"
                      >
                        {t.categories[kit.category]}
                      </span>
                    </div>
                    <p className="m-0 min-w-0 text-[12.5px] leading-[1.6] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
                      {kit.description}
                    </p>
                    <code
                      data-testid={`saved-view-kit-picker-query-${kit.id}`}
                      className="font-mono-code block max-w-full text-[12px] leading-[1.5] text-[var(--ink-muted)] [overflow-wrap:anywhere]"
                    >
                      {kit.query}
                    </code>
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        data-testid={`saved-view-kit-picker-matched-${kit.id}`}
                        className="badge-subtle shrink-0"
                      >
                        {t.matched(matched)}
                      </span>
                      <span
                        data-testid={`saved-view-kit-picker-relevance-${kit.id}`}
                        className="badge-subtle shrink-0"
                      >
                        {t.relevance(relevance)}
                      </span>
                    </div>
                    {samples.length > 0 ? (
                      <p className="m-0 min-w-0 text-[12px] leading-[1.6] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
                        <span className="sr-only">{t.samples}: </span>
                        {samples.join(" · ")}
                      </p>
                    ) : null}
                    <div className="mt-0.5">
                      {installed ? (
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          data-testid={`saved-view-kit-picker-installed-${kit.id}`}
                          aria-label={t.installedLabel(kit.title)}
                          className="btn-secondary h-8 w-full max-w-full sm:w-auto [@media(hover:none)]:h-11"
                        >
                          <CheckCircle size={15} aria-hidden="true" />
                          {t.installed}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleInstall(preview)}
                          data-testid={`saved-view-kit-picker-install-${kit.id}`}
                          aria-label={t.installLabel(kit.title)}
                          className="btn-primary h-8 w-full max-w-full sm:w-auto [@media(hover:none)]:h-11"
                        >
                          {t.install}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {filtersActive && previews.length > 0 && visible.length > 0 ? (
            <button
              type="button"
              onClick={clearFilters}
              data-testid="saved-view-kit-picker-clear-filters-inline"
              className="btn-ghost mt-3 h-7 [@media(hover:none)]:h-11"
            >
              {t.clearFilters}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
