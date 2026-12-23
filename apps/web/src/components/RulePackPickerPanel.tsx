import { memo, useId, useMemo, useState } from "react";
import {
  CheckCircle,
  DownloadSimple,
  Info,
  MagnifyingGlass,
  ShieldCheck,
  Warning,
  WarningCircle,
} from "@phosphor-icons/react";

/**
 * The picker for the curated rule packs.
 *
 * Writing the first auto-curation rule is the hardest part of using the rule engine, so the
 * product ships twelve ready-made packs. This panel is where the user browses them, and where
 * the rule linter reports what is wrong with the rules that are already on the device.
 *
 * The panel is a pure view. The packs and the lint findings arrive as plain data and every
 * action is handed back to the host, so the panel can be rendered from a preview, a test or a
 * future dialog without the core engine being wired into the web bundle first. The shapes
 * below mirror `curationRulePacks.ts` one to one, but they are declared here on purpose.
 */

export interface RulePackSummaryView {
  /** Stable identifier, also the key the host installs the pack with. */
  id: string;
  /** Human readable domain, in English. */
  category: string;
  /** Localized pack name. */
  name: string;
  /** Localized pack description. */
  description: string;
  /** How many rules the pack carries. */
  ruleCount: number;
  /** Whether the pack is already installed on this device. */
  installed?: boolean;
}

export type RuleLintSeverity = "error" | "warning" | "info";

export type RuleLintIssueCode =
  | "empty_conditions"
  | "empty_actions"
  | "duplicate_rule"
  | "broad_keyword"
  | "conflicting_actions"
  | "disabled_rule";

export interface RuleLintIssueView {
  /** The rule the issue belongs to. */
  ruleId: string;
  /** What the user calls the rule; the id is shown without it. */
  ruleName?: string;
  code: RuleLintIssueCode;
  severity: RuleLintSeverity;
  /** Localized, human readable explanation. */
  message: string;
}

export interface RulePackPickerPanelProps {
  packs: readonly RulePackSummaryView[];
  lintIssues?: readonly RuleLintIssueView[];
  locale?: string;
  onInstallPack: (packId: string) => void;
  /** Optional: lets the user jump from a lint finding to the rule that caused it. */
  onFocusRule?: (ruleId: string) => void;
  className?: string;
}

/** Every locale the panel speaks, in the order the product ships them. */
export const RULE_PACK_PICKER_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

/** The category that means "no filter". */
const ALL_CATEGORIES = "__all__";

/** Errors first, then warnings, then notes. */
const SEVERITY_RANK: Record<RuleLintSeverity, number> = { error: 0, warning: 1, info: 2 };

/** The order the severity badges are read in. */
const SEVERITY_ORDER: readonly RuleLintSeverity[] = ["error", "warning", "info"];

/**
 * The copy of the panel.
 *
 * It lives here instead of in the message catalogue, so the panel can ship without touching
 * the shared dictionary: a rule pack picker is a self-contained surface with its own wording.
 */
export interface RulePackPickerCopy {
  title: string;
  subtitle: string;
  /** Accessible name of the category row. */
  filters: string;
  /** Visible label of the "no filter" capsule. */
  all: string;
  /** Accessible name of the "no filter" capsule. */
  allCategories: string;
  /** Accessible name of the search field. */
  search: string;
  searchPlaceholder: string;
  /** How many packs are on screen right now. */
  resultCount: (n: number) => string;
  /** How many rules a pack carries. */
  ruleCount: (n: number) => string;
  install: string;
  installed: string;
  /** Accessible name of the install button, which repeats the visible label. */
  installLabel: (name: string) => string;
  /** Accessible name of the disabled installed badge, which repeats the visible label. */
  installedLabel: (name: string) => string;
  /** No pack was handed to the panel at all. */
  empty: string;
  /** The search or the category filter hid every pack. */
  noMatch: string;
  clearSearch: string;
  lintTitle: string;
  /** How many findings the linter reported. */
  issueCount: (n: number) => string;
  /** Shown when the linter found nothing at all. */
  lintOk: string;
  /** Accessible name of the jump-to-rule button. */
  lintFocus: string;
  severity: Record<RuleLintSeverity, string>;
}

const COPY: Record<string, RulePackPickerCopy> = {
  "zh-TW": {
    title: "策展預設規則包",
    subtitle: "挑一組領域預設規則一次安裝，讓自動分類更快開始。",
    filters: "規則包分類",
    all: "全部",
    allCategories: "全部分類",
    search: "搜尋規則包",
    searchPlaceholder: "依名稱或描述搜尋",
    resultCount: (n) => `${n} 組規則包`,
    ruleCount: (n) => `${n} 條規則`,
    install: "安裝規則包",
    installed: "已安裝",
    installLabel: (name) => `安裝規則包：${name}`,
    installedLabel: (name) => `已安裝：${name}`,
    empty: "目前沒有可用的規則包。",
    noMatch: "找不到符合的規則包，換個關鍵字試試。",
    clearSearch: "清除搜尋",
    lintTitle: "規則健康檢查",
    issueCount: (n) => `${n} 項待處理`,
    lintOk: "所有規則檢查通過",
    lintFocus: "前往規則",
    severity: { error: "錯誤", warning: "警告", info: "提示" },
  },
  "zh-CN": {
    title: "策展预设规则包",
    subtitle: "挑一组领域预设规则一次安装，让自动分类更快开始。",
    filters: "规则包分类",
    all: "全部",
    allCategories: "全部分类",
    search: "搜索规则包",
    searchPlaceholder: "按名称或描述搜索",
    resultCount: (n) => `${n} 组规则包`,
    ruleCount: (n) => `${n} 条规则`,
    install: "安装规则包",
    installed: "已安装",
    installLabel: (name) => `安装规则包：${name}`,
    installedLabel: (name) => `已安装：${name}`,
    empty: "目前没有可用的规则包。",
    noMatch: "找不到符合条件的规则包，换个关键字试试。",
    clearSearch: "清除搜索",
    lintTitle: "规则健康检查",
    issueCount: (n) => `${n} 项待处理`,
    lintOk: "所有规则检查通过",
    lintFocus: "前往规则",
    severity: { error: "错误", warning: "警告", info: "提示" },
  },
  en: {
    title: "Curated rule packs",
    subtitle:
      "Install a ready-made pack of rules and let the curator sort your library from the first click.",
    filters: "Rule pack categories",
    all: "All",
    allCategories: "All categories",
    search: "Search rule packs",
    searchPlaceholder: "Search by name or description",
    resultCount: (n) => `${n} ${n === 1 ? "pack" : "packs"}`,
    ruleCount: (n) => `${n} ${n === 1 ? "rule" : "rules"}`,
    install: "Install pack",
    installed: "Installed",
    installLabel: (name) => `Install pack: ${name}`,
    installedLabel: (name) => `Installed: ${name}`,
    empty: "No rule packs are available right now.",
    noMatch: "No rule pack matches that search. Try another keyword.",
    clearSearch: "Clear search",
    lintTitle: "Rule health check",
    issueCount: (n) => `${n} ${n === 1 ? "finding" : "findings"}`,
    lintOk: "All rules pass the check",
    lintFocus: "Go to rule",
    severity: { error: "Error", warning: "Warning", info: "Note" },
  },
  ja: {
    title: "策展プリセットルールパック",
    subtitle:
      "領域別のプリセットルールをまとめて入れれば、自動分類をすぐに始められます。",
    filters: "ルールパックのカテゴリ",
    all: "すべて",
    allCategories: "すべてのカテゴリ",
    search: "ルールパックを検索",
    searchPlaceholder: "名前または説明で検索",
    resultCount: (n) => `ルールパック ${n} 件`,
    ruleCount: (n) => `ルール ${n} 件`,
    install: "ルールパックを導入",
    installed: "導入済み",
    installLabel: (name) => `ルールパックを導入：${name}`,
    installedLabel: (name) => `導入済み：${name}`,
    empty: "利用できるルールパックはありません。",
    noMatch: "検索条件に一致するルールパックはありません。別のキーワードをお試しください。",
    clearSearch: "検索条件を消す",
    lintTitle: "ルール健全性チェック",
    issueCount: (n) => `未解決 ${n} 件`,
    lintOk: "すべてのルールがチェックに合格しました",
    lintFocus: "ルールへ移動",
    severity: { error: "エラー", warning: "警告", info: "情報" },
  },
  ko: {
    title: "큐레이션 프리셋 규칙 팩",
    subtitle:
      "분야별 프리셋 규칙을 한 번에 설치하고 자동 분류를 바로 시작하세요.",
    filters: "규칙 팩 분류",
    all: "전체",
    allCategories: "모든 분류",
    search: "규칙 팩 검색",
    searchPlaceholder: "이름 또는 설명으로 검색",
    resultCount: (n) => `규칙 팩 ${n}개`,
    ruleCount: (n) => `규칙 ${n}개`,
    install: "규칙 팩 설치",
    installed: "설치됨",
    installLabel: (name) => `규칙 팩 설치: ${name}`,
    installedLabel: (name) => `설치됨: ${name}`,
    empty: "사용할 수 있는 규칙 팩이 없습니다.",
    noMatch: "검색어와 일치하는 규칙 팩이 없습니다. 다른 키워드를 시도해 보세요.",
    clearSearch: "검색어 지우기",
    lintTitle: "규칙 상태 점검",
    issueCount: (n) => `확인 필요 ${n}건`,
    lintOk: "모든 규칙이 점검을 통과했습니다",
    lintFocus: "규칙으로 이동",
    severity: { error: "오류", warning: "경고", info: "참고" },
  },
};

/** The copy for a locale, with English as the fallback for anything unknown. */
export function rulePackPickerCopy(locale?: string): RulePackPickerCopy {
  return (locale && COPY[locale]) || COPY.en;
}

/**
 * The categories of the packs, in the order they first appear.
 *
 * Duplicates are removed, so a domain that ships four packs only gets one capsule.
 */
export function collectRulePackCategories(
  packs: readonly RulePackSummaryView[],
): readonly string[] {
  const seen: string[] = [];
  for (const pack of toList(packs)) {
    const category = typeof pack?.category === "string" ? pack.category.trim() : "";
    if (!category || seen.includes(category)) continue;
    seen.push(category);
  }
  return seen;
}

/** A defensive copy of a list that may arrive as anything at all. */
function toList<T>(value: readonly T[] | undefined | null): T[] {
  if (!Array.isArray(value)) return [];
  return [...(value as readonly T[])];
}

/**
 * The findings of the linter, errors first.
 *
 * The sort is stable, so two findings of the same severity keep the order the linter gave them.
 */
export function sortRuleLintIssues(
  issues: readonly RuleLintIssueView[],
): readonly RuleLintIssueView[] {
  return toList(issues).sort(
    (a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3),
  );
}

/** True when the pack shows up under the given name or description. */
function matchesQuery(pack: RulePackSummaryView, query: string): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  const name = typeof pack.name === "string" ? pack.name.toLowerCase() : "";
  const description = typeof pack.description === "string" ? pack.description.toLowerCase() : "";
  return name.includes(needle) || description.includes(needle);
}

/** The pill that carries the category filters. */
const CAPSULE =
  "btn-press inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] border-0 px-2.5 text-[12px] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]";

/** The severity badge carries a word, so the colour is never the only signal. */
const SEVERITY_BADGE =
  "inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px] font-medium";

function RulePackPickerPanelInner({
  packs,
  lintIssues,
  locale = "en",
  onInstallPack,
  onFocusRule,
  className = "",
}: RulePackPickerPanelProps) {
  const copy = rulePackPickerCopy(locale);
  const searchId = useId();
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [query, setQuery] = useState("");

  const all = useMemo(() => toList(packs), [packs]);
  const categories = useMemo(() => collectRulePackCategories(all), [all]);
  const trimmedQuery = query.trim();

  const visible = useMemo(
    () =>
      all.filter((pack) => {
        if (category !== ALL_CATEGORIES && pack.category !== category) return false;
        return matchesQuery(pack, trimmedQuery.toLowerCase());
      }),
    [all, category, trimmedQuery],
  );

  const findings = useMemo(() => sortRuleLintIssues(lintIssues ?? []), [lintIssues]);
  const findingCounts = useMemo(() => {
    const counts: Record<RuleLintSeverity, number> = { error: 0, warning: 0, info: 0 };
    for (const issue of findings) {
      if (SEVERITY_ORDER.includes(issue.severity)) counts[issue.severity] += 1;
    }
    return counts;
  }, [findings]);

  // A category that no longer exists in the packs must not hide the whole list.
  const activeCategory = categories.includes(category) ? category : ALL_CATEGORIES;

  return (
    <section
      className={`@container w-full min-w-0 ${className}`}
      aria-label={copy.title}
      data-testid="rule-pack-picker-panel"
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="heading-section m-0">{copy.title}</h2>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>
        </div>
        <span
          className="tabular shrink-0 text-[12px]"
          style={{ color: "var(--ink-secondary)" }}
          data-testid="rule-pack-result-count"
        >
          {copy.resultCount(visible.length)}
        </span>
      </div>

      <div className="flex flex-col gap-2.5">
        <div
          role="group"
          aria-label={copy.filters}
          className="flex min-w-0 flex-wrap items-center gap-1.5"
          data-testid="rule-pack-filters"
        >
          <button
            type="button"
            aria-pressed={activeCategory === ALL_CATEGORIES}
            aria-label={copy.allCategories}
            onClick={() => setCategory(ALL_CATEGORIES)}
            className={CAPSULE}
            style={{
              background: activeCategory === ALL_CATEGORIES ? "var(--surface-active)" : "transparent",
              color: activeCategory === ALL_CATEGORIES ? "var(--ink)" : "var(--ink-muted)",
            }}
            data-testid="rule-pack-category"
            data-category={ALL_CATEGORIES}
          >
            {copy.all}
          </button>
          {categories.map((entry) => {
            const selected = activeCategory === entry;
            return (
              <button
                key={entry}
                type="button"
                aria-pressed={selected}
                aria-label={entry}
                onClick={() => setCategory(entry)}
                className={CAPSULE}
                style={{
                  background: selected ? "var(--surface-active)" : "transparent",
                  color: selected ? "var(--ink)" : "var(--ink-muted)",
                }}
                data-testid="rule-pack-category"
                data-category={entry}
              >
                {entry}
              </button>
            );
          })}
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <MagnifyingGlass
            size={15}
            aria-hidden="true"
            className="shrink-0"
            style={{ color: "var(--ink-muted)" }}
          />
          <label htmlFor={searchId} className="sr-only">
            {copy.search}
          </label>
          <input
            id={searchId}
            type="search"
            className="field-input h-8 min-w-0 flex-1 py-0 text-[13px]"
            placeholder={copy.searchPlaceholder}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            data-testid="rule-pack-search"
          />
          {query ? (
            <button
              type="button"
              aria-label={copy.clearSearch}
              onClick={() => setQuery("")}
              className="btn-ghost shrink-0"
              style={{ padding: "5px 9px" }}
              data-testid="rule-pack-clear-search"
            >
              {copy.clearSearch}
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-3">
        {visible.length === 0 ? (
          <div
            className="card-surface flex flex-col items-center gap-2 px-6 py-8 text-center"
            data-testid="rule-pack-empty"
          >
            <p className="m-0 text-[13px]" style={{ color: "var(--ink-muted)" }}>
              {all.length === 0 ? copy.empty : copy.noMatch}
            </p>
            {all.length === 0 ? null : (
              <button
                type="button"
                aria-label={copy.clearSearch}
                onClick={() => {
                  setQuery("");
                  setCategory(ALL_CATEGORIES);
                }}
                className="btn-secondary"
                style={{ padding: "6px 12px" }}
                data-testid="rule-pack-reset"
              >
                {copy.clearSearch}
              </button>
            )}
          </div>
        ) : (
          <ul
            className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2"
            data-testid="rule-pack-list"
          >
            {visible.map((pack) => {
              const installed = pack.installed === true;
              return (
                <li key={pack.id} className="min-w-0 list-none">
                  <article
                    className="card-surface flex h-full min-w-0 flex-col px-4 py-4"
                    data-testid="rule-pack-card"
                    data-pack-id={pack.id}
                    data-installed={installed ? "true" : "false"}
                  >
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
                      <h3
                        className="m-0 min-w-0 flex-1 text-[14px] font-medium leading-[1.35] [overflow-wrap:anywhere]"
                        data-testid="rule-pack-name"
                      >
                        {pack.name}
                      </h3>
                      <span
                        className="tabular shrink-0 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                        style={{
                          background: "var(--surface-active)",
                          color: "var(--ink-secondary)",
                          boxShadow: "inset 0 0 0 1px var(--border)",
                        }}
                        data-testid="rule-pack-rule-count"
                      >
                        {copy.ruleCount(pack.ruleCount)}
                      </span>
                    </div>

                    <p
                      className="mt-1.5 mb-0 min-w-0 flex-1 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere]"
                      style={{ color: "var(--ink-muted)" }}
                      data-testid="rule-pack-description"
                    >
                      {pack.description}
                    </p>

                    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
                      {installed ? (
                        <button
                          type="button"
                          disabled
                          aria-label={copy.installedLabel(pack.name)}
                          className="btn-secondary inline-flex items-center gap-1.5"
                          style={{ padding: "6px 11px", cursor: "not-allowed" }}
                          data-testid="rule-pack-installed"
                        >
                          <CheckCircle size={14} weight="bold" aria-hidden="true" />
                          {copy.installed}
                        </button>
                      ) : (
                        <button
                          type="button"
                          aria-label={copy.installLabel(pack.name)}
                          onClick={() => onInstallPack(pack.id)}
                          className="btn-primary inline-flex items-center gap-1.5"
                          style={{ padding: "6px 12px" }}
                          data-testid="rule-pack-install"
                        >
                          <DownloadSimple size={14} weight="bold" aria-hidden="true" />
                          {copy.install}
                        </button>
                      )}
                      <span
                        className="min-w-0 truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                        style={{
                          background: "var(--starlight-soft)",
                          color: "var(--starlight-ink)",
                          boxShadow: "inset 0 0 0 1px var(--starlight-line)",
                        }}
                        data-testid="rule-pack-category-tag"
                      >
                        {pack.category}
                      </span>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <section
        className="mt-6 min-w-0"
        aria-label={copy.lintTitle}
        data-testid="rule-pack-lint"
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="heading-section m-0" data-testid="rule-pack-lint-title">
            {copy.lintTitle}
          </h3>
          {findings.length > 0 ? (
            <span
              className="tabular shrink-0 text-[12px]"
              style={{ color: "var(--ink-secondary)" }}
              data-testid="rule-pack-lint-count"
            >
              {copy.issueCount(findings.length)}
            </span>
          ) : null}
        </div>

        {findings.length === 0 ? (
          <p
            className="m-0 inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[12.5px]"
            style={{ background: "var(--status-ok-soft)", color: "var(--status-ok)" }}
            data-testid="rule-pack-lint-ok"
          >
            <ShieldCheck size={15} weight="bold" aria-hidden="true" />
            {copy.lintOk}
          </p>
        ) : (
          <>
            <ul
              className="m-0 list-none p-0"
              data-testid="rule-pack-lint-list"
              aria-label={copy.lintTitle}
            >
              {findings.map((issue, index) => {
                const severity = issue.severity;
                const tone =
                  severity === "error"
                    ? { color: "var(--status-danger)", background: "var(--status-danger-soft)" }
                    : severity === "warning"
                      ? { color: "var(--status-warn)", background: "var(--status-warn-soft)" }
                      : { color: "var(--ink-secondary)", background: "var(--surface-active)" };
                const Icon =
                  severity === "error"
                    ? WarningCircle
                    : severity === "warning"
                      ? Warning
                      : Info;
                return (
                  <li
                    key={`${issue.ruleId}-${index}`}
                    className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                    data-testid="rule-pack-lint-issue"
                    data-severity={severity}
                    data-code={issue.code}
                    data-rule-id={issue.ruleId}
                  >
                    <span
                      className={SEVERITY_BADGE}
                      style={{ color: tone.color, background: tone.background }}
                      data-testid="rule-pack-lint-severity"
                    >
                      <Icon size={12} weight="bold" aria-hidden="true" />
                      {copy.severity[severity]}
                    </span>
                    <span
                      className="min-w-0 flex-1 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere]"
                      style={{ color: "var(--ink-secondary)" }}
                      data-testid="rule-pack-lint-message"
                    >
                      {issue.message}
                    </span>
                    <code
                      className="font-mono-code shrink-0 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                      style={{
                        background: "var(--surface-active)",
                        color: "var(--ink-muted)",
                        boxShadow: "inset 0 0 0 1px var(--border)",
                      }}
                      data-testid="rule-pack-lint-code"
                    >
                      {issue.code}
                    </code>
                    {onFocusRule ? (
                      <button
                        type="button"
                        aria-label={`${copy.lintFocus}: ${issue.ruleName ?? issue.ruleId}`}
                        onClick={() => onFocusRule(issue.ruleId)}
                        className="btn-ghost min-w-0 max-w-full text-[11.5px]"
                        style={{ padding: "4px 8px" }}
                        data-testid="rule-pack-lint-focus"
                      >
                        <span className="min-w-0 truncate">{issue.ruleName ?? issue.ruleId}</span>
                      </button>
                    ) : (
                      <span
                        className="font-mono-code shrink-0 text-[11.5px]"
                        style={{ color: "var(--ink-faint)" }}
                        data-testid="rule-pack-lint-rule"
                      >
                        {issue.ruleName ?? issue.ruleId}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="sr-only" role="status" data-testid="rule-pack-lint-status">
              {SEVERITY_ORDER.filter((severity) => findingCounts[severity] > 0)
                .map((severity) => `${copy.severity[severity]}: ${findingCounts[severity]}`)
                .join(", ")}
            </p>
          </>
        )}
      </section>
    </section>
  );
}

/**
 * Browses the curated rule packs and shows what the rule linter found.
 *
 * The panel holds no engine state: the host owns the packs, the findings and every action.
 */
export const RulePackPickerPanel = memo(RulePackPickerPanelInner);
