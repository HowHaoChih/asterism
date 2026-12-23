/**
 * Release impact dialog: what an upgrade brings, before anybody reads the full release notes.
 *
 * Controlled and offline: the caller runs `analyzeReleaseImpact` and hands over the report. Only
 * its types are imported here, so the dialog adds no engine code to its chunk. Release text is
 * untrusted and rendered as React text nodes; links are built from validated names and always
 * point to https://github.com. The five-locale copy lives here, so the global bundle stays as is.
 */
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowSquareOut,
  Check,
  Copy,
  Path,
  PlusCircle,
  ShieldWarning,
  Warning,
  Wrench,
  X,
  type Icon,
} from "@phosphor-icons/react";
import type {
  ReleaseHighlightCategory,
  ReleaseImpactLevel,
  ReleaseImpactReport,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";

export interface ReleaseImpactModalProps {
  open: boolean;
  report: ReleaseImpactReport | null;
  previousTagName?: string | null;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** The report covers only an excerpt of the notes; the dialog says so. */
  excerptOnly?: boolean;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const RELEASE_IMPACT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type ReleaseImpactLocale = (typeof RELEASE_IMPACT_LOCALES)[number];

export const RELEASE_IMPACT_CATEGORIES: readonly ReleaseHighlightCategory[] = [
  "security",
  "breaking",
  "deprecation",
  "performance",
  "feature",
  "fix",
];

export interface ReleaseImpactStrings {
  title: string;
  close: string;
  level: Record<ReleaseImpactLevel, string>;
  /** One sentence on what to do. */
  advice: Record<ReleaseImpactLevel, string>;
  jump: Record<ReleaseImpactReport["semverJump"], string>;
  category: Record<ReleaseHighlightCategory, string>;
  all: string;
  filterLabel: string;
  advisories: string;
  highlights: string;
  migration: string;
  empty: string;
  /** Major version whose notes list no breaking change. */
  silentMajor: string;
  /** Says that only an excerpt was read. */
  excerptOnly: string;
  hidden: (count: number) => string;
  moreAdvisories: (count: number) => string;
  copy: string;
  copied: string;
  copyFailed: string;
  openRelease: string;
  newTab: string;
}

export const RELEASE_IMPACT_STRINGS: Record<ReleaseImpactLocale, ReleaseImpactStrings> = {
  "zh-TW": {
    title: "升級影響分析",
    close: "關閉升級影響分析",
    level: {
      critical_security: "重大安全更新",
      breaking: "破壞性變更",
      notable_feature: "重要新功能",
      maintenance: "例行維護",
    },
    advice: {
      critical_security: "內含安全性修補，建議儘快升級。",
      breaking: "可能需要修改程式碼，請先測試再升級。",
      notable_feature: "未發現破壞性變更，可視需求升級。",
      maintenance: "以修正與維護為主，可安心擇期升級。",
    },
    jump: { major: "主版本", minor: "次版本", patch: "修訂版本", prerelease: "預覽版", unknown: "跳階不明" },
    category: {
      security: "安全",
      breaking: "破壞性變更",
      deprecation: "棄用",
      performance: "效能",
      feature: "功能",
      fix: "修復",
    },
    all: "全部",
    filterLabel: "依分類篩選",
    advisories: "安全公告",
    highlights: "重點變更",
    migration: "遷移提示",
    empty: "版本說明中沒有可辨識的重點，請查看完整的 GitHub Release。",
    silentMajor: "這是主版本更新，但版本說明未列出破壞性變更，升級前請先確認。",
    excerptOnly: "依版本說明摘錄分析，完整內容請看 GitHub Release。",
    hidden: (n) => `另有 ${n} 項重要變更未列出，請查看完整的 GitHub Release。`,
    moreAdvisories: (n) => `另有 ${n} 項公告`,
    copy: "複製升級摘要（Markdown）",
    copied: "已複製升級摘要",
    copyFailed: "複製失敗，請允許使用剪貼簿。",
    openRelease: "查看 GitHub Release",
    newTab: "（在新分頁開啟）",
  },
  "zh-CN": {
    title: "升级影响分析",
    close: "关闭升级影响分析",
    level: {
      critical_security: "重大安全更新",
      breaking: "破坏性变更",
      notable_feature: "重要新功能",
      maintenance: "例行维护",
    },
    advice: {
      critical_security: "包含安全修复，建议尽快升级。",
      breaking: "可能需要修改代码，请先测试再升级。",
      notable_feature: "未发现破坏性变更，可按需升级。",
      maintenance: "以修复与维护为主，可放心择期升级。",
    },
    jump: { major: "主版本", minor: "次版本", patch: "修订版本", prerelease: "预览版", unknown: "跨度不明" },
    category: {
      security: "安全",
      breaking: "破坏性变更",
      deprecation: "弃用",
      performance: "性能",
      feature: "功能",
      fix: "修复",
    },
    all: "全部",
    filterLabel: "按分类筛选",
    advisories: "安全公告",
    highlights: "重点变更",
    migration: "迁移提示",
    empty: "版本说明中没有可识别的重点，请查看完整的 GitHub Release。",
    silentMajor: "这是主版本更新，但版本说明未列出破坏性变更，升级前请先确认。",
    excerptOnly: "依据版本说明摘录分析，完整内容请看 GitHub Release。",
    hidden: (n) => `另有 ${n} 项重要变更未列出，请查看完整的 GitHub Release。`,
    moreAdvisories: (n) => `另有 ${n} 项公告`,
    copy: "复制升级摘要（Markdown）",
    copied: "已复制升级摘要",
    copyFailed: "复制失败，请允许使用剪贴板。",
    openRelease: "查看 GitHub Release",
    newTab: "（在新标签页打开）",
  },
  en: {
    title: "Upgrade impact",
    close: "Close upgrade impact",
    level: {
      critical_security: "Critical security",
      breaking: "Breaking changes",
      notable_feature: "Notable features",
      maintenance: "Maintenance",
    },
    advice: {
      critical_security: "Contains security fixes. Upgrade soon.",
      breaking: "Your code may need changes. Test before you upgrade.",
      notable_feature: "No breaking changes found. Upgrade when it suits you.",
      maintenance: "Mostly fixes and upkeep. Safe to schedule for later.",
    },
    jump: { major: "Major", minor: "Minor", patch: "Patch", prerelease: "Prerelease", unknown: "Unknown step" },
    category: {
      security: "Security",
      breaking: "Breaking",
      deprecation: "Deprecated",
      performance: "Performance",
      feature: "Features",
      fix: "Fixes",
    },
    all: "All",
    filterLabel: "Filter by category",
    advisories: "Security advisories",
    highlights: "Highlights",
    migration: "Migration hints",
    empty: "Nothing recognizable in the release notes. Read the full release on GitHub.",
    silentMajor: "This is a major version, but its notes list no breaking change. Check before you upgrade.",
    excerptOnly: "Based on an excerpt of the release notes. The full text is on GitHub.",
    hidden: (n) => `${n} more important ${n === 1 ? "change is" : "changes are"} not listed. Read the full release on GitHub.`,
    moreAdvisories: (n) => `${n} more`,
    copy: "Copy upgrade summary (Markdown)",
    copied: "Upgrade summary copied",
    copyFailed: "Copy failed. Allow clipboard access and try again.",
    openRelease: "View GitHub release",
    newTab: "(opens in a new tab)",
  },
  ja: {
    title: "アップグレードの影響",
    close: "アップグレードの影響を閉じる",
    level: {
      critical_security: "重大なセキュリティ更新",
      breaking: "破壊的変更",
      notable_feature: "注目の新機能",
      maintenance: "メンテナンス",
    },
    advice: {
      critical_security: "セキュリティ修正を含みます。早めの更新をおすすめします。",
      breaking: "コードの修正が必要になる可能性があります。テストしてから更新してください。",
      notable_feature: "破壊的変更は見つかりませんでした。必要に応じて更新してください。",
      maintenance: "修正と保守が中心です。都合のよいときに更新できます。",
    },
    jump: { major: "メジャー", minor: "マイナー", patch: "パッチ", prerelease: "プレリリース", unknown: "更新幅不明" },
    category: {
      security: "セキュリティ",
      breaking: "破壊的変更",
      deprecation: "非推奨",
      performance: "性能",
      feature: "機能",
      fix: "修正",
    },
    all: "すべて",
    filterLabel: "分類で絞り込む",
    advisories: "セキュリティ情報",
    highlights: "主な変更",
    migration: "移行のヒント",
    empty: "リリースノートから要点を読み取れませんでした。GitHub で全文を確認してください。",
    silentMajor: "メジャー更新ですが、破壊的変更の記載がありません。更新前に確認してください。",
    excerptOnly: "リリースノートの抜粋をもとにした分析です。全文は GitHub で確認できます。",
    hidden: (n) => `ほかに重要な変更が ${n} 件あります。GitHub で全文を確認してください。`,
    moreAdvisories: (n) => `ほか ${n} 件`,
    copy: "概要をコピー（Markdown）",
    copied: "概要をコピーしました",
    copyFailed: "コピーできませんでした。クリップボードの使用を許可してください。",
    openRelease: "GitHub Release を見る",
    newTab: "（新しいタブで開きます）",
  },
  ko: {
    title: "업그레이드 영향 분석",
    close: "업그레이드 영향 분석 닫기",
    level: {
      critical_security: "중대 보안 업데이트",
      breaking: "호환성 변경",
      notable_feature: "주요 새 기능",
      maintenance: "유지 보수",
    },
    advice: {
      critical_security: "보안 수정이 포함되어 있습니다. 빨리 업그레이드하세요.",
      breaking: "코드 수정이 필요할 수 있습니다. 먼저 테스트하세요.",
      notable_feature: "호환성을 깨는 변경은 찾지 못했습니다. 필요할 때 업그레이드하세요.",
      maintenance: "수정과 유지 보수 위주입니다. 편한 때에 업그레이드하세요.",
    },
    jump: { major: "메이저", minor: "마이너", patch: "패치", prerelease: "사전 출시", unknown: "변경 폭 불명" },
    category: {
      security: "보안",
      breaking: "호환성 변경",
      deprecation: "지원 중단",
      performance: "성능",
      feature: "기능",
      fix: "수정",
    },
    all: "전체",
    filterLabel: "분류별 필터",
    advisories: "보안 권고",
    highlights: "주요 변경",
    migration: "마이그레이션 힌트",
    empty: "릴리스 노트에서 요점을 찾지 못했습니다. GitHub에서 전체 내용을 확인하세요.",
    silentMajor: "메이저 버전이지만 호환성 변경이 적혀 있지 않습니다. 업그레이드 전에 확인하세요.",
    excerptOnly: "릴리스 노트 일부를 바탕으로 한 분석입니다. 전체 내용은 GitHub에서 확인하세요.",
    hidden: (n) => `중요한 변경이 ${n}개 더 있습니다. GitHub에서 전체 내용을 확인하세요.`,
    moreAdvisories: (n) => `외 ${n}개`,
    copy: "요약 복사(Markdown)",
    copied: "요약을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 사용을 허용하세요.",
    openRelease: "GitHub 릴리스 보기",
    newTab: "(새 탭에서 열림)",
  },
};

export function resolveReleaseImpactLocale(locale?: string | null): ReleaseImpactLocale {
  return RELEASE_IMPACT_LOCALES.find((known) => known === locale) ?? "en";
}

/* -------------------------------------------------------------------------- */
/* Links and Markdown                                                         */
/* -------------------------------------------------------------------------- */

const REPO_NAME = /^[A-Za-z0-9-]{1,100}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const GHSA_ID = /^GHSA(?:-[0-9a-z]{4}){3}$/;

/** The release page, or null when the names cannot form a safe GitHub URL. */
export function releaseUrl(repoFullName: string, tagName: string): string | null {
  if (!REPO_NAME.test(repoFullName) || !tagName || /^\.{1,2}$/.test(tagName)) return null;
  try {
    return `https://github.com/${repoFullName}/releases/tag/${encodeURIComponent(tagName)}`;
  } catch {
    // A lone surrogate cannot be encoded.
    return null;
  }
}

/** GitHub addresses advisories by GHSA id only, so a CVE id stays plain text. */
export function advisoryUrl(id: string): string | null {
  return GHSA_ID.test(id) ? `https://github.com/advisories/${id}` : null;
}

/** Untrusted text as literal Markdown. */
const markdownText = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]{}#|~]/g, "\\$&");

const versionStep = (report: ReleaseImpactReport, previousTagName?: string | null): string =>
  previousTagName ? `${previousTagName} → ${report.tagName}` : report.tagName;

export function buildReleaseImpactMarkdown(
  report: ReleaseImpactReport,
  previousTagName?: string | null,
  locale?: string | null,
): string {
  const t = RELEASE_IMPACT_STRINGS[resolveReleaseImpactLocale(locale)];
  const blocks = [
    `## ${markdownText(report.repoFullName)} ${markdownText(versionStep(report, previousTagName))}`,
    `**${t.level[report.impactLevel]}** · ${t.jump[report.semverJump]}\n${t.advice[report.impactLevel]}`,
  ];
  if (report.advisories.length > 0) {
    const ids = report.advisories.map((id) => {
      const url = advisoryUrl(id);
      return url ? `[${id}](${url})` : markdownText(id);
    });
    blocks.push(`**${t.advisories}**: ${ids.join(", ")}`);
  }
  if (report.highlights.length > 0) {
    const lines = report.highlights.map((item) => `- **${t.category[item.category]}**: ${markdownText(item.text)}`);
    blocks.push(`### ${t.highlights}\n\n${lines.join("\n")}`);
  }
  if (report.migrationHints.length > 0) {
    blocks.push(`### ${t.migration}\n\n${report.migrationHints.map((hint) => `- ${markdownText(hint)}`).join("\n")}`);
  }
  const url = releaseUrl(report.repoFullName, report.tagName);
  if (url) blocks.push(`[GitHub Release](${url})`);
  return `${blocks.join("\n\n")}\n`;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

interface Tone {
  color: string;
  background: string;
}

const DANGER: Tone = { color: "var(--status-danger)", background: "var(--status-danger-soft)" };
const WARN: Tone = { color: "var(--status-warn)", background: "var(--status-warn-soft)" };
const SIGNAL: Tone = { color: "var(--signal-accent)", background: "var(--signal-accent-soft)" };
const NEUTRAL: Tone = { color: "var(--ink-secondary)", background: "var(--surface-active)" };

const LEVEL_LOOK: Record<ReleaseImpactLevel, { icon: Icon; tone: Tone }> = {
  critical_security: { icon: ShieldWarning, tone: DANGER },
  breaking: { icon: Warning, tone: WARN },
  notable_feature: { icon: PlusCircle, tone: SIGNAL },
  maintenance: { icon: Wrench, tone: NEUTRAL },
};

const CATEGORY_TONE: Record<ReleaseHighlightCategory, Tone> = {
  security: DANGER,
  breaking: WARN,
  deprecation: WARN,
  performance: SIGNAL,
  feature: SIGNAL,
  fix: NEUTRAL,
};

const MAX_ADVISORY_CHIPS = 8;
const CHIP = "badge-subtle max-w-full font-mono-code";
const ACTION = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";

type Filter = "all" | ReleaseHighlightCategory;

export function ReleaseImpactModal({ open, report, ...rest }: ReleaseImpactModalProps) {
  if (!open || !report) return null;
  // Another release starts with a fresh filter and no stale "copied" message.
  return <ReleaseImpactPanel key={`${report.repoFullName}@${report.tagName}`} report={report} {...rest} />;
}

function ReleaseImpactPanel({
  report,
  previousTagName,
  locale,
  excerptOnly,
  onClose,
}: Omit<ReleaseImpactModalProps, "open" | "report"> & { report: ReleaseImpactReport }) {
  const activeLocale = resolveReleaseImpactLocale(locale);
  const t = RELEASE_IMPACT_STRINGS[activeLocale];
  const id = useId();
  const [filter, setFilter] = useState<Filter>("all");
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  const { highlights, migrationHints, advisories } = report;
  const countOf = (value: Filter): number =>
    value === "all" ? highlights.length : highlights.filter((item) => item.category === value).length;
  const visible = filter === "all" ? highlights : highlights.filter((item) => item.category === filter);
  const hiddenCount =
    Math.max(0, report.securityCount - countOf("security")) +
    Math.max(0, report.breakingCount - countOf("breaking")) +
    Math.max(0, report.deprecationCount - countOf("deprecation"));
  const url = releaseUrl(report.repoFullName, report.tagName);
  const { icon: LevelIcon, tone } = LEVEL_LOOK[report.impactLevel];

  const copySummary = async () => {
    let next: "copied" | "failed" = "copied";
    try {
      await navigator.clipboard.writeText(buildReleaseImpactMarkdown(report, previousTagName, activeLocale));
    } catch {
      next = "failed";
    }
    if (mountedRef.current) setStatus(next);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" lang={activeLocale}>
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title ${id}-repo`}
        aria-describedby={`${id}-advice`}
        data-testid="release-impact-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[640px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2 id={`${id}-title`} className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]">
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <p
            id={`${id}-repo`}
            className="m-0 font-mono-code text-[15px] font-semibold leading-[1.4] text-[var(--ink)] [overflow-wrap:anywhere]"
          >
            {report.repoFullName}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span
              data-testid="release-impact-level"
              data-level={report.impactLevel}
              className="badge-subtle"
              style={tone}
            >
              <LevelIcon size={13} weight="bold" aria-hidden="true" />
              {t.level[report.impactLevel]}
            </span>
            <span data-testid="release-impact-version" className={CHIP} style={{ whiteSpace: "normal", flexShrink: 1 }}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{versionStep(report, previousTagName)}</span>
            </span>
            <span data-testid="release-impact-jump" className="badge-subtle">
              {t.jump[report.semverJump]}
            </span>
          </div>
          <p id={`${id}-advice`} className="m-0 mt-2.5 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">
            {t.advice[report.impactLevel]}
          </p>
          {excerptOnly && (
            <p data-testid="release-impact-excerpt" className="m-0 mt-1 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">
              {t.excerptOnly}
            </p>
          )}
          {report.impactLevel === "breaking" && report.breakingCount === 0 && (
            <p data-testid="release-impact-silent-major" className="m-0 mt-1 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">
              {t.silentMajor}
            </p>
          )}

          {advisories.length > 0 && (
            <ul aria-label={t.advisories} className="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0">
              {advisories.slice(0, MAX_ADVISORY_CHIPS).map((advisory) => {
                const href = advisoryUrl(advisory);
                return (
                  <li key={advisory} className="flex max-w-full">
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${CHIP} underline underline-offset-2 [@media(hover:none)]:min-h-6`}
                        style={DANGER}
                      >
                        {advisory}
                        <span className="sr-only"> {t.newTab}</span>
                      </a>
                    ) : (
                      <span className={CHIP} style={DANGER}>
                        {advisory}
                      </span>
                    )}
                  </li>
                );
              })}
              {advisories.length > MAX_ADVISORY_CHIPS && (
                <li className="badge-subtle">{t.moreAdvisories(advisories.length - MAX_ADVISORY_CHIPS)}</li>
              )}
            </ul>
          )}

          {migrationHints.length > 0 && (
            <section aria-labelledby={`${id}-migration`} className="callout-starlight mt-4">
              <h3 id={`${id}-migration`} className="heading-section m-0 flex items-center gap-1.5">
                <Path size={15} aria-hidden="true" />
                {t.migration}
              </h3>
              <ul className="m-0 mt-1.5 flex list-disc flex-col gap-1 pl-4 text-[13px] leading-[1.6]">
                {migrationHints.map((hint) => (
                  <li key={hint} className="[overflow-wrap:anywhere]">
                    {hint}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby={`${id}-highlights`} className="mt-5">
            <h3 id={`${id}-highlights`} className="heading-section m-0">
              {t.highlights}
            </h3>
            {highlights.length === 0 ? (
              <p data-testid="release-impact-empty" className="m-0 mt-2 text-[13px] leading-[1.6] text-[var(--ink-muted)]">
                {t.empty}
              </p>
            ) : (
              <>
                <div role="group" aria-label={t.filterLabel} className="mt-2 flex flex-wrap gap-1.5">
                  {(["all", ...RELEASE_IMPACT_CATEGORIES] as const).map((value) => {
                    const active = value === filter;
                    const count = countOf(value);
                    return (
                      <button
                        key={value}
                        type="button"
                        data-filter={value}
                        aria-pressed={active}
                        disabled={count === 0}
                        onClick={() => setFilter(value)}
                        className="btn-ghost h-7 [@media(hover:none)]:h-11"
                        style={{
                          padding: "0 10px",
                          fontSize: 12,
                          borderColor: active ? "var(--accent)" : "var(--border-strong)",
                          ...(active ? { background: "var(--accent-soft)", color: "var(--ink)" } : null),
                        }}
                      >
                        {value === "all" ? t.all : t.category[value]} <span className="tabular">{count}</span>
                      </button>
                    );
                  })}
                </div>
                <ul data-testid="release-impact-list" className="m-0 mt-2 list-none p-0">
                  {visible.map((item) => (
                    <li
                      key={item.text}
                      data-category={item.category}
                      className="flex flex-col items-start gap-1 border-0 border-b border-solid border-[var(--divider)] py-2.5 last:border-b-0 sm:flex-row sm:gap-3"
                    >
                      <span className="flex shrink-0 sm:w-[104px]">
                        <span className="badge-subtle" style={CATEGORY_TONE[item.category]}>
                          {t.category[item.category]}
                        </span>
                      </span>
                      <span className="min-w-0 text-[13px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]">
                        {item.text}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {hiddenCount > 0 && (
              <p data-testid="release-impact-hidden" className="m-0 mt-2 text-[12px] leading-[1.6] text-[var(--ink-muted)]">
                {t.hidden(hiddenCount)}
              </p>
            )}
          </section>
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={() => void copySummary()} className={`btn-primary ${ACTION}`}>
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {t.copy}
            </button>
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className={`btn-secondary no-underline ${ACTION}`}
              >
                <ArrowSquareOut size={15} aria-hidden="true" />
                {t.openRelease}
                <span className="sr-only"> {t.newTab}</span>
              </a>
            )}
          </div>
          <p
            role="status"
            data-testid="release-impact-status"
            className="m-0 mt-1.5 min-h-[18px] text-[12px] leading-[1.5]"
            style={{ color: status === "failed" ? "var(--status-danger)" : "var(--ink-muted)" }}
          >
            {status === "copied" ? t.copied : status === "failed" ? t.copyFailed : ""}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
