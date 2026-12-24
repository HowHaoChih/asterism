/**
 * Tag taxonomy studio: diagnose the tag system of a starred library and repair it
 * in one batch.
 *
 * The dialog is presentation only. The caller builds the report with the core
 * taxonomy engine and hands it over as plain data; the dialog shows the health
 * score, the duplicate / synonym / typo merge suggestions, the orphan single-use
 * tags and the frequent topics that deserve a tag of their own. Every repair is
 * reported back through a callback, so nothing is written behind the user's back.
 *
 * It mirrors the shapes of the core engine without importing it, and keeps its
 * own five-locale copy.
 *
 * Everything rendered here is untrusted text from a repository: it is only ever
 * rendered as text, never as markup.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Tag, Trash, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

/** Why the engine thinks two tags are the same tag. */
export type TagMergeReason = "case_or_punctuation" | "plural_variant" | "known_synonym" | "likely_typo";

export interface TagMergeSuggestionView {
  id: string;
  canonicalTag: string;
  aliasTags: readonly string[];
  reason: TagMergeReason;
  affectedRepoCount: number;
  reasonText: string;
}

export interface OrphanTagItemView {
  tag: string;
  repoFullName: string;
}

export interface TopicPromotionSuggestionView {
  topic: string;
  repoCount: number;
  sampleRepos: readonly string[];
}

export interface TagTaxonomyReportView {
  totalRepos: number;
  distinctTagCount: number;
  projectedTagCountAfterMerges: number;
  taxonomyHealthScore: number;
  mergeSuggestions: readonly TagMergeSuggestionView[];
  orphanTags: readonly OrphanTagItemView[];
  topicPromotions: readonly TopicPromotionSuggestionView[];
  summaryText?: string;
}

export interface TagTaxonomyStudioModalProps {
  open: boolean;
  locale?: string;
  report: TagTaxonomyReportView;
  onApplyMerges: (selected: readonly TagMergeSuggestionView[]) => void | Promise<void>;
  onRemoveOrphanTag?: (tag: string, repoFullName: string) => void;
  onPromoteTopic?: (topic: string) => void;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Copy                                                                       */
/* -------------------------------------------------------------------------- */

export const TAG_TAXONOMY_STUDIO_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type TagTaxonomyStudioLocale = (typeof TAG_TAXONOMY_STUDIO_LOCALES)[number];

export interface TagTaxonomyStudioStrings {
  title: string;
  subtitle: string;
  close: string;
  overviewTitle: string;
  healthLabel: string;
  /** Holds `{score}`. */
  healthValue: string;
  currentTagsLabel: string;
  projectedTagsLabel: string;
  totalReposLabel: string;
  summaryLabel: string;
  tablistLabel: string;
  mergesTab: string;
  orphansTab: string;
  promotionsTab: string;
  mergesEmptyTitle: string;
  mergesEmptyBody: string;
  selectAll: string;
  clearAll: string;
  /** Holds `{count}`. */
  applyMerges: string;
  /** Holds `{count}`. */
  affectedRepos: string;
  mergeReasonLabel: string;
  mergesHint: string;
  orphansEmptyTitle: string;
  orphansEmptyBody: string;
  orphanRepoLabel: string;
  removeTag: string;
  promotionsEmptyTitle: string;
  promotionsEmptyBody: string;
  /** Holds `{count}`. */
  promotionRepoCount: string;
  sampleReposLabel: string;
  promoteTopic: string;
  reasons: Record<TagMergeReason, string>;
}

export const TAG_TAXONOMY_STUDIO_STRINGS: Record<TagTaxonomyStudioLocale, TagTaxonomyStudioStrings> = {
  "zh-TW": {
    title: "星標標籤體系工作室",
    subtitle: "檢查星標館藏的標籤健康度，合併重複或同義標籤，清理孤兒標籤，並把高頻主題升格為正式標籤。",
    close: "關閉",
    overviewTitle: "標籤體系總覽",
    healthLabel: "標籤體系健康度",
    healthValue: "{score} / 100",
    currentTagsLabel: "目前標籤數",
    projectedTagsLabel: "合併後預估標籤數",
    totalReposLabel: "星標專案數",
    summaryLabel: "診斷摘要",
    tablistLabel: "標籤體系檢查分頁",
    mergesTab: "重複標籤合併",
    orphansTab: "孤兒單次標籤",
    promotionsTab: "高頻主題建議補標",
    mergesEmptyTitle: "標籤體系整潔一致",
    mergesEmptyBody: "目前沒有偵測到重複、同義或拼寫錯誤的標籤，無需合併。",
    selectAll: "全選",
    clearAll: "全不選",
    applyMerges: "套用已選合併（{count} 組）",
    affectedRepos: "影響 {count} 個專案",
    mergeReasonLabel: "合併原因",
    mergesHint: "勾選要合併的標籤組別，再一次套用。",
    orphansEmptyTitle: "沒有孤兒標籤",
    orphansEmptyBody: "每個標籤都出現在兩個以上的專案中，不需要清理。",
    orphanRepoLabel: "所屬專案",
    removeTag: "移除標籤",
    promotionsEmptyTitle: "沒有待升格的主題",
    promotionsEmptyBody: "目前沒有出現次數夠多的主題需要升格為標籤。",
    promotionRepoCount: "出現於 {count} 個專案",
    sampleReposLabel: "代表專案",
    promoteTopic: "升格為標籤",
    reasons: {
      case_or_punctuation: "大小寫或標點差異",
      plural_variant: "單複數變體",
      known_synonym: "已知同義詞",
      likely_typo: "疑似拼寫錯誤",
    },
  },
  "zh-CN": {
    title: "星标标签体系工作室",
    subtitle: "检查星标收藏的标签健康度，合并重复或同义标签，清理孤儿标签，并把高频主题升级为正式标签。",
    close: "关闭",
    overviewTitle: "标签体系总览",
    healthLabel: "标签体系健康度",
    healthValue: "{score} / 100",
    currentTagsLabel: "当前标签数",
    projectedTagsLabel: "合并后预计标签数",
    totalReposLabel: "星标项目数",
    summaryLabel: "诊断摘要",
    tablistLabel: "标签体系检查分页",
    mergesTab: "重复标签合并",
    orphansTab: "孤儿单次标签",
    promotionsTab: "高频主题建议补标",
    mergesEmptyTitle: "标签体系整洁一致",
    mergesEmptyBody: "目前没有检测到重复、同义或拼写错误的标签，无需合并。",
    selectAll: "全选",
    clearAll: "全不选",
    applyMerges: "应用已选合并（{count} 组）",
    affectedRepos: "影响 {count} 个项目",
    mergeReasonLabel: "合并原因",
    mergesHint: "勾选要合并的标签组，再一次性应用。",
    orphansEmptyTitle: "没有孤儿标签",
    orphansEmptyBody: "每个标签都出现在两个以上的项目中，不需要清理。",
    orphanRepoLabel: "所属项目",
    removeTag: "移除标签",
    promotionsEmptyTitle: "没有待升级的主题",
    promotionsEmptyBody: "目前没有出现次数足够多的主题需要升级为标签。",
    promotionRepoCount: "出现于 {count} 个项目",
    sampleReposLabel: "代表项目",
    promoteTopic: "升级为标签",
    reasons: {
      case_or_punctuation: "大小写或标点差异",
      plural_variant: "单复数变体",
      known_synonym: "已知同义词",
      likely_typo: "疑似拼写错误",
    },
  },
  en: {
    title: "Starred tag taxonomy studio",
    subtitle:
      "Review the tag health of your starred library, merge duplicate or synonymous tags, clear orphan tags and promote frequent topics to real tags.",
    close: "Close",
    overviewTitle: "Taxonomy overview",
    healthLabel: "Taxonomy health",
    healthValue: "{score} / 100",
    currentTagsLabel: "Current tags",
    projectedTagsLabel: "Tags after merges",
    totalReposLabel: "Starred repos",
    summaryLabel: "Diagnosis",
    tablistLabel: "Tag taxonomy checks",
    mergesTab: "Duplicate merges",
    orphansTab: "Orphan tags",
    promotionsTab: "Topic promotions",
    mergesEmptyTitle: "Your tag system is tidy",
    mergesEmptyBody: "No duplicate, synonymous or misspelled tags were found, so there is nothing to merge.",
    selectAll: "Select all",
    clearAll: "Clear all",
    applyMerges: "Apply selected merges ({count})",
    affectedRepos: "Affects {count} repos",
    mergeReasonLabel: "Reason",
    mergesHint: "Tick the tag groups you want to merge, then apply them in one go.",
    orphansEmptyTitle: "No orphan tags",
    orphansEmptyBody: "Every tag appears on more than one repo, so nothing needs cleaning up.",
    orphanRepoLabel: "Repo",
    removeTag: "Remove tag",
    promotionsEmptyTitle: "No topics to promote",
    promotionsEmptyBody: "No topic shows up often enough to deserve a tag of its own.",
    promotionRepoCount: "Seen in {count} repos",
    sampleReposLabel: "Sample repos",
    promoteTopic: "Promote to tag",
    reasons: {
      case_or_punctuation: "Case or punctuation",
      plural_variant: "Plural variant",
      known_synonym: "Known synonym",
      likely_typo: "Likely typo",
    },
  },
  ja: {
    title: "スターのタグ体系スタジオ",
    subtitle:
      "スターしたライブラリのタグ状態を確認し、重複や同義のタグをまとめ、一度しか使われていないタグを整理し、頻度の高いトピックを正式なタグに昇格させます。",
    close: "閉じる",
    overviewTitle: "タグ体系の概要",
    healthLabel: "タグ体系の健康度",
    healthValue: "{score} / 100",
    currentTagsLabel: "現在のタグ数",
    projectedTagsLabel: "統合後の推定タグ数",
    totalReposLabel: "スター済みプロジェクト",
    summaryLabel: "診断",
    tablistLabel: "タグ体系のチェック項目",
    mergesTab: "重複タグの統合",
    orphansTab: "単独で使用されたタグ",
    promotionsTab: "頻出トピックのタグ化",
    mergesEmptyTitle: "タグ体系は整っています",
    mergesEmptyBody: "重複・同義・綴りの誤ったタグは検出されませんでした。統合は不要です。",
    selectAll: "すべて選択",
    clearAll: "すべて解除",
    applyMerges: "選択した統合を適用（{count} 件）",
    affectedRepos: "{count} 件のプロジェクトに影響",
    mergeReasonLabel: "統合の理由",
    mergesHint: "統合したいタグの組を選んで、一度に適用してください。",
    orphansEmptyTitle: "単独のタグはありません",
    orphansEmptyBody: "すべてのタグが 2 件以上のプロジェクトで使われています。整理は不要です。",
    orphanRepoLabel: "プロジェクト",
    removeTag: "タグを削除",
    promotionsEmptyTitle: "昇格するトピックはありません",
    promotionsEmptyBody: "十分に多く現れるトピックはありません。",
    promotionRepoCount: "{count} 件のプロジェクトに登場",
    sampleReposLabel: "主なプロジェクト",
    promoteTopic: "タグに昇格",
    reasons: {
      case_or_punctuation: "大文字・小文字または句読点の違い",
      plural_variant: "単数形と複数形の違い",
      known_synonym: "既知の同義語",
      likely_typo: "綴りの誤りの可能性",
    },
  },
  ko: {
    title: "스타 태그 체계 스튜디오",
    subtitle:
      "스타한 라이브러리의 태그 상태를 점검하고, 중복되거나 같은 뜻의 태그를 합치고, 혼자 쓰이는 태그를 정리하고, 자주 나오는 주제를 정식 태그로 승격합니다.",
    close: "닫기",
    overviewTitle: "태그 체계 개요",
    healthLabel: "태그 체계 건강도",
    healthValue: "{score} / 100",
    currentTagsLabel: "현재 태그 수",
    projectedTagsLabel: "병합 후 예상 태그 수",
    totalReposLabel: "스타한 프로젝트 수",
    summaryLabel: "진단",
    tablistLabel: "태그 체계 점검 탭",
    mergesTab: "중복 태그 병합",
    orphansTab: "단독 사용 태그",
    promotionsTab: "자주 쓰이는 주제 승격",
    mergesEmptyTitle: "태그 체계가 깔끔합니다",
    mergesEmptyBody: "중복되거나 같은 뜻이거나 오타인 태그가 없습니다. 병합할 것이 없습니다.",
    selectAll: "전체 선택",
    clearAll: "전체 해제",
    applyMerges: "선택한 병합 적용（{count}건）",
    affectedRepos: "프로젝트 {count}개에 영향",
    mergeReasonLabel: "병합 사유",
    mergesHint: "병합할 태그 묶음을 고른 뒤 한 번에 적용하세요.",
    orphansEmptyTitle: "단독 사용 태그가 없습니다",
    orphansEmptyBody: "모든 태그가 두 개 이상의 프로젝트에서 쓰이고 있어 정리가 필요 없습니다.",
    orphanRepoLabel: "프로젝트",
    removeTag: "태그 삭제",
    promotionsEmptyTitle: "승격할 주제가 없습니다",
    promotionsEmptyBody: "충분히 자주 나타나는 주제가 없습니다.",
    promotionRepoCount: "프로젝트 {count}개에서 등장",
    sampleReposLabel: "대표 프로젝트",
    promoteTopic: "태그로 승격",
    reasons: {
      case_or_punctuation: "대소문자 또는 문장부호 차이",
      plural_variant: "단수와 복수 변형",
      known_synonym: "알려진 동의어",
      likely_typo: "오타 가능성",
    },
  },
};

/** Unknown and malformed locales fall back to English. */
export function resolveTagTaxonomyStudioLocale(input: unknown): TagTaxonomyStudioLocale {
  if (typeof input !== "string") return "en";
  const tag = input.trim().replace(/_/g, "-").toLowerCase();
  if (!tag) return "en";
  const [language, ...subtags] = tag.split("-");
  if (language === "zh") {
    if (subtags.includes("hans")) return "zh-CN";
    return subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
  }
  if (language === "ja" || language === "ko") return language;
  if (language === "en") return "en";
  return "en";
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** A score is always a finite number between 0 and 100; anything else becomes 0. */
export function clampTaxonomyHealthScore(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  if (numeric < 0) return 0;
  if (numeric > 100) return 100;
  return Math.round(numeric);
}

/** Counts are shown as whole numbers; a broken count never renders as NaN. */
function safeCount(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric);
}

/** Untrusted text is shortened and stripped of control characters. */
function safeText(value: unknown, maxLength = 160): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

/** Fills `{placeholders}` without ever leaking an unfilled token. */
function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

const TAB_ORDER = ["merges", "orphans", "promotions"] as const;
type TabId = (typeof TAB_ORDER)[number];

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

export function TagTaxonomyStudioModal({ open, ...props }: TagTaxonomyStudioModalProps) {
  // Mounting per opening resets the selection every time the studio is opened.
  return open ? <TagTaxonomyStudioDialog {...props} /> : null;
}

function TagTaxonomyStudioDialog({
  locale,
  report,
  onApplyMerges,
  onRemoveOrphanTag,
  onPromoteTopic,
  onClose,
}: Omit<TagTaxonomyStudioModalProps, "open">) {
  const activeLocale = resolveTagTaxonomyStudioLocale(locale);
  const copy = TAG_TAXONOMY_STUDIO_STRINGS[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const tablistRef = useRef<HTMLDivElement>(null);

  const [tab, setTab] = useState<TabId>("merges");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [applying, setApplying] = useState(false);

  const suggestions = useMemo(() => {
    const list = Array.isArray(report?.mergeSuggestions) ? report.mergeSuggestions : [];
    return list.filter((item): item is TagMergeSuggestionView => Boolean(item && typeof item.id === "string"));
  }, [report]);

  const orphans = useMemo(() => {
    const list = Array.isArray(report?.orphanTags) ? report.orphanTags : [];
    return list.filter((item): item is OrphanTagItemView => Boolean(item && typeof item.tag === "string"));
  }, [report]);

  const promotions = useMemo(() => {
    const list = Array.isArray(report?.topicPromotions) ? report.topicPromotions : [];
    return list.filter(
      (item): item is TopicPromotionSuggestionView => Boolean(item && typeof item.topic === "string"),
    );
  }, [report]);

  const score = clampTaxonomyHealthScore(report?.taxonomyHealthScore);
  const healthText = fill(copy.healthValue, { score });
  const currentTagCount = safeCount(report?.distinctTagCount);
  const projectedTagCount = safeCount(report?.projectedTagCountAfterMerges);
  const totalRepoCount = safeCount(report?.totalRepos);

  // A new report means a new set of suggestions: drop a selection that no
  // longer refers to anything on screen.
  useEffect(() => {
    setSelectedIds((previous) => {
      const alive = new Set(suggestions.map((item) => item.id));
      const next = new Set<string>();
      previous.forEach((value) => {
        if (alive.has(value)) next.add(value);
      });
      return next.size === previous.size ? previous : next;
    });
  }, [suggestions]);

  const selectedSuggestions = useMemo(
    () => suggestions.filter((item) => selectedIds.has(item.id)),
    [suggestions, selectedIds],
  );
  const selectedCount = selectedSuggestions.length;

  // A repair takes its own button away. The focus stays in the panel, not on the page behind it.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || panel.contains(document.activeElement)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    panel.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')?.focus({ preventScroll: true });
  }, [report, applying, panelRef]);

  const toggleSuggestion = useCallback((suggestionId: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(suggestionId)) next.delete(suggestionId);
      else next.add(suggestionId);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIds(new Set(suggestions.map((item) => item.id)));
  }, [suggestions]);

  const clearAll = useCallback(() => {
    setSelectedIds(new Set<string>());
  }, []);

  const applyMerges = useCallback(async () => {
    if (selectedSuggestions.length === 0 || applying) return;
    setApplying(true);
    try {
      await onApplyMerges(selectedSuggestions);
    } catch {
      // The caller owns the failure handling; the dialog simply stays open.
    } finally {
      setApplying(false);
    }
  }, [applying, onApplyMerges, selectedSuggestions]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = TAB_ORDER.length - 1;
    let next: number;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    const buttons = tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
    if (TAB_ORDER[next] !== tab) setTab(TAB_ORDER[next]);
  };

  const tabLabel = (tabId: TabId): string => {
    if (tabId === "merges") return copy.mergesTab;
    if (tabId === "orphans") return copy.orphansTab;
    return copy.promotionsTab;
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-heading`}
        lang={activeLocale}
        data-testid="tag-taxonomy-studio-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[860px] flex-col overflow-hidden sm:h-[720px]"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-heading`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6">
          <p className="m-0 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>

          {/* Overview -------------------------------------------------------- */}
          <section
            className="card-surface mt-4 min-w-0 px-4 py-4"
            aria-label={copy.overviewTitle}
            data-testid="tag-taxonomy-studio-overview"
          >
            <h3 className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
              {copy.overviewTitle}
            </h3>

            <div className="mt-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
                {copy.healthLabel}
              </span>
              <span
                className="tabular text-[13px] font-medium"
                style={{ color: "var(--ink)" }}
                data-testid="tag-taxonomy-studio-health-value"
              >
                {healthText}
              </span>
            </div>

            <div
              role="progressbar"
              aria-label={`${copy.healthLabel}: ${healthText}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={score}
              aria-valuetext={healthText}
              data-testid="tag-taxonomy-studio-health-bar"
              className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
              style={{ background: "var(--surface-subtle)" }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: `${score}%`, background: "var(--status-ok)" }}
              />
            </div>

            <dl className="mt-4 grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="m-0 truncate text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.currentTagsLabel}
                </dt>
                <dd
                  className="tabular m-0 text-[15px] font-medium"
                  style={{ color: "var(--ink)" }}
                  data-testid="tag-taxonomy-studio-current-tags"
                >
                  {currentTagCount}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="m-0 truncate text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.projectedTagsLabel}
                </dt>
                <dd
                  className="tabular m-0 text-[15px] font-medium"
                  style={{ color: "var(--ink)" }}
                  data-testid="tag-taxonomy-studio-projected-tags"
                >
                  {projectedTagCount}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="m-0 truncate text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.totalReposLabel}
                </dt>
                <dd
                  className="tabular m-0 text-[15px] font-medium"
                  style={{ color: "var(--ink)" }}
                  data-testid="tag-taxonomy-studio-total-repos"
                >
                  {totalRepoCount}
                </dd>
              </div>
            </dl>

            {typeof report?.summaryText === "string" && report.summaryText.trim().length > 0 ? (
              <p
                className="mt-3 mb-0 text-[12px]"
                style={{ color: "var(--ink-secondary)" }}
                data-testid="tag-taxonomy-studio-summary"
              >
                <span className="font-medium">{copy.summaryLabel}</span>{" "}
                {safeText(report.summaryText, 400)}
              </p>
            ) : null}
          </section>

          {/* Tabs ------------------------------------------------------------ */}
          <div
            ref={tablistRef}
            role="tablist"
            aria-label={copy.tablistLabel}
            className="mt-4 flex min-w-0 flex-wrap gap-x-4 gap-y-1 border-b"
            style={{ borderColor: "var(--divider)" }}
            data-testid="tag-taxonomy-studio-tablist"
          >
            {TAB_ORDER.map((tabId, index) => {
              const active = tabId === tab;
              return (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${tabId}`}
                  aria-selected={active}
                  aria-controls={`${id}-panel-${tabId}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setTab(tabId)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  className="tab-underline"
                  data-testid={`tag-taxonomy-studio-tab-${tabId}`}
                >
                  {tabLabel(tabId)}
                </button>
              );
            })}
          </div>

          {/* Merges ---------------------------------------------------------- */}
          <div
            role="tabpanel"
            id={`${id}-panel-merges`}
            aria-labelledby={`${id}-tab-merges`}
            tabIndex={0}
            hidden={tab !== "merges"}
            className="mt-3 min-w-0 focus:outline-none"
            data-testid="tag-taxonomy-studio-panel-merges"
          >
            <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={selectAll}
                disabled={suggestions.length === 0}
                className={`btn-ghost ${ACTION_CLASS}`}
                data-testid="tag-taxonomy-studio-select-all"
              >
                {copy.selectAll}
              </button>
              <button
                type="button"
                onClick={clearAll}
                disabled={suggestions.length === 0}
                className={`btn-ghost ${ACTION_CLASS}`}
                data-testid="tag-taxonomy-studio-clear-all"
              >
                {copy.clearAll}
              </button>
              <button
                type="button"
                onClick={() => {
                  void applyMerges();
                }}
                disabled={selectedCount === 0 || applying}
                className={`btn-primary ${ACTION_CLASS}`}
                data-testid="tag-taxonomy-studio-apply-merges"
              >
                {fill(copy.applyMerges, { count: selectedCount })}
              </button>
            </div>

            {suggestions.length === 0 ? (
              <div
                className="card-surface min-w-0 px-6 py-8 text-center"
                data-testid="tag-taxonomy-studio-merges-empty"
              >
                <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
                  {copy.mergesEmptyTitle}
                </p>
                <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.mergesEmptyBody}
                </p>
              </div>
            ) : (
              <>
                <p className="mt-0 mb-2 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.mergesHint}
                </p>

                <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="tag-taxonomy-studio-merge-list">
                  {suggestions.map((suggestion) => {
                    const checked = selectedIds.has(suggestion.id);
                    const aliases = suggestion.aliasTags.map((alias) => safeText(alias, 80)).join(", ");
                    const canonical = safeText(suggestion.canonicalTag, 80);
                    return (
                      <li
                        key={suggestion.id}
                        className="card-surface min-w-0 px-3 py-3"
                        data-testid={`tag-taxonomy-studio-merge-row-${suggestion.id}`}
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <input
                            type="checkbox"
                            id={`${id}-merge-${suggestion.id}`}
                            checked={checked}
                            onChange={() => toggleSuggestion(suggestion.id)}
                            aria-labelledby={`${id}-merge-label-${suggestion.id}`}
                            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer"
                            style={{ accentColor: "var(--accent)" }}
                          />
                          <div className="min-w-0 flex-1">
                            <label
                              id={`${id}-merge-label-${suggestion.id}`}
                              htmlFor={`${id}-merge-${suggestion.id}`}
                              className="block min-w-0 cursor-pointer break-words text-[13px]"
                              style={{ color: "var(--ink)" }}
                            >
                              <span className="break-all" style={{ color: "var(--ink-secondary)" }}>
                                {aliases}
                              </span>
                              <span aria-hidden="true" className="px-1.5">
                                →
                              </span>
                              <span className="break-all font-medium">{canonical}</span>
                            </label>

                            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                              <span
                                className="inline-flex max-w-full items-center gap-1 rounded-[var(--radius-sm)] px-2 py-0.5 text-[11.5px] leading-[1.5]"
                                style={{
                                  background: "var(--accent-soft)",
                                  color: "var(--accent)",
                                }}
                              >
                                <Tag size={12} aria-hidden="true" />
                                <span className="min-w-0 truncate">
                                  {copy.mergeReasonLabel}: {copy.reasons[suggestion.reason] ?? suggestion.reason}
                                </span>
                              </span>
                              <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                                {fill(copy.affectedRepos, { count: safeCount(suggestion.affectedRepoCount) })}
                              </span>
                            </div>

                            {suggestion.reasonText ? (
                              <p
                                className="mt-1 mb-0 break-words text-[11.5px]"
                                style={{ color: "var(--ink-muted)" }}
                                data-testid={`tag-taxonomy-studio-merge-reason-${suggestion.id}`}
                              >
                                {safeText(suggestion.reasonText, 240)}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>

          {/* Orphans --------------------------------------------------------- */}
          <div
            role="tabpanel"
            id={`${id}-panel-orphans`}
            aria-labelledby={`${id}-tab-orphans`}
            tabIndex={0}
            hidden={tab !== "orphans"}
            className="mt-3 min-w-0 focus:outline-none"
            data-testid="tag-taxonomy-studio-panel-orphans"
          >
            {orphans.length === 0 ? (
              <div
                className="card-surface min-w-0 px-6 py-8 text-center"
                data-testid="tag-taxonomy-studio-orphans-empty"
              >
                <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
                  {copy.orphansEmptyTitle}
                </p>
                <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.orphansEmptyBody}
                </p>
              </div>
            ) : (
              <ul
                className="m-0 flex list-none flex-col gap-2 p-0"
                data-testid="tag-taxonomy-studio-orphan-list"
              >
                {orphans.map((orphan, index) => (
                  <li
                    key={`${orphan.tag}-${orphan.repoFullName}-${index}`}
                    className="card-surface min-w-0 px-3 py-3"
                    data-testid={`tag-taxonomy-studio-orphan-row-${index}`}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                      <div className="min-w-0 flex-1">
                        <p
                          className="m-0 break-all text-[13px] font-medium"
                          style={{ color: "var(--ink)" }}
                          data-testid={`tag-taxonomy-studio-orphan-tag-${index}`}
                        >
                          {safeText(orphan.tag, 80)}
                        </p>
                        <p className="mt-0.5 mb-0 break-all text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                          {copy.orphanRepoLabel}: {safeText(orphan.repoFullName, 120)}
                        </p>
                      </div>
                      {onRemoveOrphanTag ? (
                        <button
                          type="button"
                          onClick={() => onRemoveOrphanTag(orphan.tag, orphan.repoFullName)}
                          className={`btn-ghost ${ACTION_CLASS}`}
                          data-testid={`tag-taxonomy-studio-remove-orphan-${index}`}
                        >
                          <Trash size={14} aria-hidden="true" />
                          <span>{copy.removeTag}</span>
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Promotions ------------------------------------------------------ */}
          <div
            role="tabpanel"
            id={`${id}-panel-promotions`}
            aria-labelledby={`${id}-tab-promotions`}
            tabIndex={0}
            hidden={tab !== "promotions"}
            className="mt-3 min-w-0 focus:outline-none"
            data-testid="tag-taxonomy-studio-panel-promotions"
          >
            {promotions.length === 0 ? (
              <div
                className="card-surface min-w-0 px-6 py-8 text-center"
                data-testid="tag-taxonomy-studio-promotions-empty"
              >
                <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
                  {copy.promotionsEmptyTitle}
                </p>
                <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.promotionsEmptyBody}
                </p>
              </div>
            ) : (
              <ul
                className="m-0 flex list-none flex-col gap-2 p-0"
                data-testid="tag-taxonomy-studio-promotion-list"
              >
                {promotions.map((promotion, index) => (
                  <li
                    key={promotion.topic}
                    className="card-surface min-w-0 px-3 py-3"
                    data-testid={`tag-taxonomy-studio-promotion-row-${index}`}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                      <div className="min-w-0 flex-1">
                        <p
                          className="m-0 break-all text-[13px] font-medium"
                          style={{ color: "var(--ink)" }}
                          data-testid={`tag-taxonomy-studio-promotion-topic-${index}`}
                        >
                          {safeText(promotion.topic, 80)}
                        </p>
                        <p className="mt-0.5 mb-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                          {fill(copy.promotionRepoCount, { count: safeCount(promotion.repoCount) })}
                        </p>
                        {promotion.sampleRepos.length > 0 ? (
                          <p className="mt-0.5 mb-0 break-all text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                            {copy.sampleReposLabel}:{" "}
                            {promotion.sampleRepos.slice(0, 3).map((repo) => safeText(repo, 80)).join(", ")}
                          </p>
                        ) : null}
                      </div>
                      {onPromoteTopic ? (
                        <button
                          type="button"
                          onClick={() => onPromoteTopic(promotion.topic)}
                          className={`btn-ghost ${ACTION_CLASS}`}
                          data-testid={`tag-taxonomy-studio-promote-${index}`}
                        >
                          <Check size={14} aria-hidden="true" />
                          <span>{copy.promoteTopic}</span>
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
