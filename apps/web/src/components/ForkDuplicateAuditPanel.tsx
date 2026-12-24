/**
 * Fork & duplicate audit panel: high-precision clean-up suggestions for a starred library.
 *
 * The panel is a pure view. It holds no engine state, imports no audit engine and never
 * touches the network: the host runs the audit and hands over a report. The report shape is
 * declared here, so the panel can be rendered from a preview, a test or a future library view
 * before the engine is merged.
 *
 * Safety posture:
 *   - Every repository name is validated before it reaches a callback or a link.
 *   - The built-in Markdown fallback only ever emits `https://github.com/owner/repo` links,
 *     and masks credential-shaped text before anything leaves the app.
 *   - No markup is written by hand and no colour is hard-coded: everything uses theme tokens.
 */
import { memo, useMemo, useState } from "react";
import { downloadTextFile } from "../lib/download";

/* -------------------------------------------------------------------------- */
/* Report shape                                                                */
/* -------------------------------------------------------------------------- */

export type DuplicateAuditKind =
  | "fork_and_parent"
  | "shared_homepage"
  | "archived_replacement";

export interface DuplicateAuditFindingView {
  id: string;
  kind: DuplicateAuditKind;
  /** The project that stays starred. */
  keepFullName: string;
  /** The project that may be retired (unstarred / cleaned up). */
  retireFullName: string;
  /** Why the two projects are considered the same. */
  sharedSignal: string;
  /** The sentence that explains the suggestion. */
  reasonText: string;
}

export interface ForkDuplicateAuditReportView {
  totalReposScanned: number;
  findings: readonly DuplicateAuditFindingView[];
  countsByKind: Record<DuplicateAuditKind, number>;
  retirableCount: number;
  summaryText?: string;
}

export interface ForkDuplicateAuditPanelProps {
  report: ForkDuplicateAuditReportView;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** Host supplied formatter; the built-in safe fallback is used when it is absent. */
  onFormatMarkdown?: (report: ForkDuplicateAuditReportView) => string;
  onInspectRepo?: (fullName: string) => void;
  onRetireRepo?: (retireFullName: string, findingId: string) => void;
  onDismissFinding?: (findingId: string) => void;
  onCopyMarkdown?: (markdown: string) => void | Promise<void>;
  onDownloadMarkdown?: (markdown: string, filename: string) => void;
}

/* -------------------------------------------------------------------------- */
/* Copy                                                                        */
/* -------------------------------------------------------------------------- */

export type ForkDuplicateAuditLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export interface ForkDuplicateAuditCopy {
  title: string;
  subtitle: string;
  scanned: string;
  groups: string;
  retirable: string;
  copyMarkdown: string;
  downloadMarkdown: string;
  copied: string;
  copyFailed: string;
  downloaded: string;
  filterLabel: string;
  filterAll: string;
  kind: Record<DuplicateAuditKind, string>;
  keep: string;
  retire: string;
  inspect: string;
  retireAction: string;
  dismiss: string;
  signal: string;
  reason: string;
  cleanTitle: string;
  cleanBody: string;
  emptyFilter: string;
  summary: (groups: number, scanned: number) => string;
}

export const FORK_DUPLICATE_AUDIT_LOCALES: readonly ForkDuplicateAuditLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export const FORK_DUPLICATE_AUDIT_COPY: Record<ForkDuplicateAuditLocale, ForkDuplicateAuditCopy> = {
  "zh-TW": {
    title: "Fork／同源重複清理稽核",
    subtitle:
      "針對「原專案與 Fork 並存」、「已封存舊版與同名活躍替代」、「同官網重複專案」三類情形的高精準度清理建議。",
    scanned: "已掃描專案",
    groups: "發現重複組",
    retirable: "建議清理專案",
    copyMarkdown: "複製 Markdown 清單",
    downloadMarkdown: "下載清單",
    copied: "已複製 Markdown 清單",
    copyFailed: "複製失敗，請允許使用剪貼簿後再試一次。",
    downloaded: "已下載 Markdown 清單",
    filterLabel: "依類型篩選",
    filterAll: "全部",
    kind: {
      fork_and_parent: "Fork 與原專案",
      archived_replacement: "已封存的替代版",
      shared_homepage: "同官網重複",
    },
    keep: "建議保留",
    retire: "建議清理",
    inspect: "檢視",
    retireAction: "清理／取消星標",
    dismiss: "略過",
    signal: "共同訊號",
    reason: "原因",
    cleanTitle: "館藏乾淨",
    cleanBody: "未偵測到重複的 Fork、已封存的替代版或同官網重複專案。",
    emptyFilter: "這個類型目前沒有建議。",
    summary: (groups, scanned) => `在 ${scanned} 個專案中發現 ${groups} 組重複。`,
  },
  "zh-CN": {
    title: "Fork／同源重复清理审计",
    subtitle:
      "针对「原项目与 Fork 并存」、「已归档旧版与同名活跃替代」、「同官网重复项目」三类情形的高精准度清理建议。",
    scanned: "已扫描项目",
    groups: "发现重复组",
    retirable: "建议清理项目",
    copyMarkdown: "复制 Markdown 清单",
    downloadMarkdown: "下载清单",
    copied: "已复制 Markdown 清单",
    copyFailed: "复制失败，请允许使用剪贴板后再试一次。",
    downloaded: "已下载 Markdown 清单",
    filterLabel: "按类型筛选",
    filterAll: "全部",
    kind: {
      fork_and_parent: "Fork 与原项目",
      archived_replacement: "已归档的替代版",
      shared_homepage: "同官网重复",
    },
    keep: "建议保留",
    retire: "建议清理",
    inspect: "查看",
    retireAction: "清理／取消星标",
    dismiss: "跳过",
    signal: "共同信号",
    reason: "原因",
    cleanTitle: "馆藏干净",
    cleanBody: "未检测到重复的 Fork、已归档的替代版或同官网重复项目。",
    emptyFilter: "这个类型目前没有建议。",
    summary: (groups, scanned) => `在 ${scanned} 个项目中发现 ${groups} 组重复。`,
  },
  en: {
    title: "Fork & duplicate audit",
    subtitle:
      "High-precision clean-up suggestions for a fork next to its parent, an archived release with a living replacement, and two projects on the same homepage.",
    scanned: "Repositories scanned",
    groups: "Duplicate groups",
    retirable: "Suggested clean-ups",
    copyMarkdown: "Copy Markdown list",
    downloadMarkdown: "Download list",
    copied: "Markdown list copied",
    copyFailed: "Copy failed. Allow clipboard access and try again.",
    downloaded: "Markdown list downloaded",
    filterLabel: "Filter by kind",
    filterAll: "All",
    kind: {
      fork_and_parent: "Fork & parent",
      archived_replacement: "Archived replacement",
      shared_homepage: "Same homepage",
    },
    keep: "Keep",
    retire: "Retire",
    inspect: "Inspect",
    retireAction: "Retire / unstar",
    dismiss: "Skip",
    signal: "Shared signal",
    reason: "Why",
    cleanTitle: "Your library is clean",
    cleanBody:
      "No duplicate fork, archived replacement or same-homepage project was found in this collection.",
    emptyFilter: "Nothing to suggest in this category yet.",
    summary: (groups, scanned) =>
      `${groups} duplicate ${groups === 1 ? "group" : "groups"} found across ${scanned} repositories.`,
  },
  ja: {
    title: "Fork／同源重複の整理監査",
    subtitle:
      "「元のプロジェクトと Fork が併存」「アーカイブ済み旧版と同名の稼働中代替」「同一ホームページの重複」の3種類について、高精度な整理提案を出します。",
    scanned: "スキャンしたリポジトリ",
    groups: "重複グループ",
    retirable: "整理候補",
    copyMarkdown: "Markdown リストをコピー",
    downloadMarkdown: "リストをダウンロード",
    copied: "Markdown リストをコピーしました",
    copyFailed: "コピーに失敗しました。クリップボードを許可して再試行してください。",
    downloaded: "Markdown リストをダウンロードしました",
    filterLabel: "種類で絞り込む",
    filterAll: "すべて",
    kind: {
      fork_and_parent: "Fork と元プロジェクト",
      archived_replacement: "アーカイブ済み代替版",
      shared_homepage: "同一ホームページ",
    },
    keep: "残す提案",
    retire: "整理する提案",
    inspect: "開く",
    retireAction: "整理／スター解除",
    dismiss: "スキップ",
    signal: "共通点",
    reason: "理由",
    cleanTitle: "ライブラリは綺麗です",
    cleanBody:
      "重複した Fork、アーカイブ済みの代替版、同一ホームページのプロジェクトは見つかりませんでした。",
    emptyFilter: "この種類の提案はまだありません。",
    summary: (groups, scanned) => `${scanned} 件中 ${groups} 組の重複が見つかりました。`,
  },
  ko: {
    title: "Fork／동일 출처 중복 정리 감사",
    subtitle:
      "「원본 프로젝트와 Fork가 함께 있음」「보관된 구버전과 동명의 활성 대체본」「같은 홈페이지의 중복 프로젝트」세 가지 경우에 대한 높은 정확도의 정리 제안을 보여드립니다.",
    scanned: "검사한 저장소",
    groups: "발견된 중복 묶음",
    retirable: "정리 대상 저장소",
    copyMarkdown: "Markdown 목록 복사",
    downloadMarkdown: "목록 다운로드",
    copied: "Markdown 목록을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드를 허용한 뒤 다시 시도하세요.",
    downloaded: "Markdown 목록을 다운로드했습니다",
    filterLabel: "유형으로 필터링",
    filterAll: "전체",
    kind: {
      fork_and_parent: "Fork와 원본",
      archived_replacement: "보관된 대체본",
      shared_homepage: "같은 홈페이지",
    },
    keep: "유지 권장",
    retire: "정리 권장",
    inspect: "열기",
    retireAction: "정리／스타 해제",
    dismiss: "건너뛰기",
    signal: "공통 신호",
    reason: "이유",
    cleanTitle: "라이브러리가 깔끔합니다",
    cleanBody:
      "중복된 Fork, 보관된 대체본, 같은 홈페이지의 프로젝트를 찾지 못했습니다.",
    emptyFilter: "이 유형에는 아직 제안이 없습니다.",
    summary: (groups, scanned) =>
      `${scanned}개 저장소에서 ${groups}개의 중복 묶음을 찾았습니다.`,
  },
};

/** The copy for a locale; unknown locales fall back to English. */
export function forkDuplicateAuditCopy(locale?: string): ForkDuplicateAuditCopy {
  if (typeof locale === "string") {
    const key = locale.trim() as ForkDuplicateAuditLocale;
    if (FORK_DUPLICATE_AUDIT_LOCALES.includes(key)) {
      return FORK_DUPLICATE_AUDIT_COPY[key];
    }
  }
  return FORK_DUPLICATE_AUDIT_COPY.en;
}

/* -------------------------------------------------------------------------- */
/* Numbers                                                                     */
/* -------------------------------------------------------------------------- */

/** A whole, finite, non-negative count. NaN and Infinity never reach the page. */
export function safeAuditCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/* -------------------------------------------------------------------------- */
/* Repository names                                                            */
/* -------------------------------------------------------------------------- */

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * True only for a plain `owner/repo` pair that GitHub would accept.
 * Anything else (spaces, extra slashes, traversal, markup) is refused.
 */
export function isSafeRepoFullName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!value || value !== value.trim()) return false;
  const parts = value.split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!OWNER_PATTERN.test(owner)) return false;
  if (!REPO_PATTERN.test(repo)) return false;
  if (repo === "." || repo === ".." || repo.includes("..")) return false;
  if (owner.includes("..")) return false;
  return true;
}

/** The canonical GitHub URL of a safe name, or null when the name is not safe. */
export function safeRepoUrl(value: unknown): string | null {
  if (!isSafeRepoFullName(value)) return null;
  return `https://github.com/${value}`;
}

/* -------------------------------------------------------------------------- */
/* De-identification                                                           */
/* -------------------------------------------------------------------------- */

/** What a masked credential looks like in an exported list. */
export const AUDIT_SECRET_PLACEHOLDER = "***";

const TOKEN_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /gh[pousr]_[A-Za-z0-9_.-]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:npm|hf|gsk|r8)_[A-Za-z0-9]{16,}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g,
  /https?:\/\/[^\s/@]{1,256}@/g,
  /((?:passw(?:or)?d|passphrase|pwd|secret|token|(?:api|access|private|auth)[_-]?key)[\w-]{0,40}\s{0,4}[:=：＝]\s{0,4})(?:"[^"]+"|'[^']+'|[^\s"',;]{4,})/gi,
];

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/**
 * Masks credential-shaped text and removes control characters.
 * A false positive costs a word; a miss leaks a secret into an exported file.
 */
export function maskAuditSecrets(text: unknown): string {
  if (typeof text !== "string" || !text) return "";
  let out = text.replace(CONTROL_CHARS, " ");
  for (const shape of TOKEN_SHAPES) {
    out = out.replace(shape, (match) => {
      // Keep the shape of a key=value pair, drop the value.
      const separator = match.match(/[:=：＝]/);
      if (!separator) return AUDIT_SECRET_PLACEHOLDER;
      const at = match.indexOf(separator[0]);
      return `${match.slice(0, at + 1)}${AUDIT_SECRET_PLACEHOLDER}`;
    });
  }
  out = out.replace(/[A-Za-z0-9]{32,}/g, (run) =>
    /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run) ? AUDIT_SECRET_PLACEHOLDER : run,
  );
  return out;
}

/* -------------------------------------------------------------------------- */
/* The built-in Markdown fallback                                              */
/* -------------------------------------------------------------------------- */

/** The file name proposed when the list is downloaded. */
export const FORK_DUPLICATE_AUDIT_FILENAME = "asterism-fork-duplicate-audit.md";

/** The findings of a report, as a list that is always safe to render. */
function toFindingList(value: unknown): readonly DuplicateAuditFindingView[] {
  return Array.isArray(value) ? (value as DuplicateAuditFindingView[]) : [];
}

const KIND_ORDER: readonly DuplicateAuditKind[] = [
  "fork_and_parent",
  "archived_replacement",
  "shared_homepage",
];

const MARKDOWN_HEADINGS: Record<DuplicateAuditKind, string> = {
  fork_and_parent: "Fork & parent",
  archived_replacement: "Archived replacement",
  shared_homepage: "Same homepage",
};

/**
 * The built-in, dependency free Markdown list.
 *
 * Only validated repository names are written, and only as
 * `https://github.com/owner/repo` links. Every free text is masked first, so a
 * credential that slipped into a description cannot leave the app.
 */
export function buildForkDuplicateAuditMarkdown(
  report: ForkDuplicateAuditReportView,
): string {
  const findings = toFindingList(report?.findings);
  const scanned = safeAuditCount(report?.totalReposScanned);
  const groups = findings.length;
  const retirable = safeAuditCount(report?.retirableCount);
  const lines: string[] = [];
  lines.push("# Fork & duplicate audit", "");
  lines.push(`- Repositories scanned: ${scanned}`);
  lines.push(`- Duplicate groups: ${groups}`);
  lines.push(`- Suggested clean-ups: ${retirable}`);
  lines.push("");
  for (const finding of findings) {
    const kind: DuplicateAuditKind =
      finding && KIND_ORDER.includes(finding.kind) ? finding.kind : "shared_homepage";
    lines.push(`## ${MARKDOWN_HEADINGS[kind]}`, "");
    const keepUrl = safeRepoUrl(finding?.keepFullName);
    const retireUrl = safeRepoUrl(finding?.retireFullName);
    if (keepUrl) lines.push(`- Keep: ${keepUrl}`);
    if (retireUrl) lines.push(`- Retire: ${retireUrl}`);
    const signal = maskAuditSecrets(finding?.sharedSignal);
    const reason = maskAuditSecrets(finding?.reasonText);
    if (signal) lines.push(`  - Shared signal: ${signal}`);
    if (reason) lines.push(`  - Why: ${reason}`);
    lines.push("");
  }
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* The panel                                                                   */
/* -------------------------------------------------------------------------- */

const FILTERS = ["all", "fork_and_parent", "archived_replacement", "shared_homepage"] as const;
type FilterValue = (typeof FILTERS)[number];

function ForkDuplicateAuditPanelInner({
  report,
  locale,
  onFormatMarkdown,
  onInspectRepo,
  onRetireRepo,
  onDismissFinding,
  onCopyMarkdown,
  onDownloadMarkdown,
}: ForkDuplicateAuditPanelProps) {
  const copy = forkDuplicateAuditCopy(locale);
  const [filter, setFilter] = useState<FilterValue>("all");
  const [feedback, setFeedback] = useState<"copied" | "failed" | "downloaded" | null>(null);

  const findings = toFindingList(report?.findings);
  const scanned = safeAuditCount(report?.totalReposScanned);
  const retirable = safeAuditCount(report?.retirableCount);
  const hasFindings = findings.length > 0;

  const counts = useMemo(() => {
    const result: Record<FilterValue, number> = {
      all: findings.length,
      fork_and_parent: 0,
      archived_replacement: 0,
      shared_homepage: 0,
    };
    for (const finding of findings) {
      if (finding && KIND_ORDER.includes(finding.kind)) {
        result[finding.kind] += 1;
      }
    }
    return result;
  }, [findings]);

  const visible = useMemo(
    () =>
      filter === "all"
        ? findings
        : findings.filter((finding) => finding && finding.kind === filter),
    [filter, findings],
  );

  const markdown = useMemo(() => {
    let source: string;
    if (typeof onFormatMarkdown === "function") {
      try {
        const custom = onFormatMarkdown(report);
        source = typeof custom === "string" && custom.trim() ? custom : "";
      } catch {
        // A broken formatter must not stop the panel from exporting.
        source = "";
      }
    } else {
      source = "";
    }
    const fallback = source || buildForkDuplicateAuditMarkdown(report);
    // Nothing leaves the app with a credential in it, whoever wrote the list.
    return maskAuditSecrets(fallback);
  }, [onFormatMarkdown, report]);

  const summary =
    typeof report?.summaryText === "string" && report.summaryText.trim()
      ? report.summaryText
      : copy.summary(findings.length, scanned);

  const handleCopy = async () => {
    try {
      if (typeof onCopyMarkdown === "function") {
        await onCopyMarkdown(markdown);
      } else if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(markdown);
      } else {
        setFeedback("failed");
        return;
      }
      setFeedback("copied");
    } catch {
      setFeedback("failed");
    }
  };

  const handleDownload = () => {
    try {
      if (typeof onDownloadMarkdown === "function") {
        onDownloadMarkdown(markdown, FORK_DUPLICATE_AUDIT_FILENAME);
      } else {
        downloadTextFile({
          filename: FORK_DUPLICATE_AUDIT_FILENAME,
          content: markdown,
          mimeType: "text/markdown;charset=utf-8",
        });
      }
      setFeedback("downloaded");
    } catch {
      setFeedback("failed");
    }
  };

  const feedbackText =
    feedback === "copied"
      ? copy.copied
      : feedback === "downloaded"
        ? copy.downloaded
        : feedback === "failed"
          ? copy.copyFailed
          : "";

  return (
    <section
      aria-labelledby="fork-duplicate-audit-title"
      data-testid="fork-duplicate-audit-panel"
      className="min-w-0"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 id="fork-duplicate-audit-title" className="heading-section m-0">
            {copy.title}
          </h2>
          <p
            className="m-0 mt-1 max-w-[64ch] text-[12.5px] leading-[1.5]"
            style={{ color: "var(--ink-muted)" }}
          >
            {copy.subtitle}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 11px" }}
            disabled={!hasFindings}
            onClick={() => void handleCopy()}
            aria-label={copy.copyMarkdown}
            data-testid="fork-duplicate-copy"
          >
            {copy.copyMarkdown}
          </button>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 11px" }}
            disabled={!hasFindings}
            onClick={handleDownload}
            aria-label={copy.downloadMarkdown}
            data-testid="fork-duplicate-download"
          >
            {copy.downloadMarkdown}
          </button>
          <span
            role="status"
            data-testid="fork-duplicate-status"
            className="min-w-0 text-[12px] leading-[1.5]"
            style={{ color: "var(--ink-muted)" }}
          >
            {feedbackText}
          </span>
        </div>
      </header>

      <dl
        aria-label={copy.title}
        data-testid="fork-duplicate-kpis"
        className="m-0 mt-3 grid gap-3 border-0 border-t border-solid border-[var(--divider)] pt-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 132px), 1fr))" }}
      >
        <div className="min-w-0">
          <dt className="text-[12px] text-[var(--ink-muted)]">{copy.scanned}</dt>
          <dd
            data-testid="fork-duplicate-kpi-scanned"
            className="tabular m-0 text-[20px] font-semibold leading-none text-[var(--ink)]"
          >
            {scanned}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[12px] text-[var(--ink-muted)]">{copy.groups}</dt>
          <dd
            data-testid="fork-duplicate-kpi-groups"
            className="tabular m-0 text-[20px] font-semibold leading-none text-[var(--ink)]"
          >
            {findings.length}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[12px] text-[var(--ink-muted)]">{copy.retirable}</dt>
          <dd
            data-testid="fork-duplicate-kpi-retirable"
            className="tabular m-0 text-[20px] font-semibold leading-none text-[var(--ink)]"
          >
            {retirable}
          </dd>
        </div>
      </dl>

      <p
        data-testid="fork-duplicate-summary"
        className="m-0 mt-2 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]"
      >
        {summary}
      </p>

      <div
        role="group"
        aria-label={copy.filterLabel}
        data-testid="fork-duplicate-filters"
        className="mt-3 flex flex-wrap gap-1.5"
      >
        {FILTERS.map((value) => {
          const active = value === filter;
          const label = value === "all" ? copy.filterAll : copy.kind[value];
          const text = `${label} ${counts[value]}`;
          return (
            <button
              key={value}
              type="button"
              data-testid={`fork-duplicate-filter-${value}`}
              data-filter={value}
              aria-pressed={active}
              aria-label={text}
              onClick={() => setFilter(value)}
              className="btn-ghost h-7 [@media(hover:none)]:h-11"
              style={{
                padding: "0 10px",
                fontSize: 12,
                borderColor: active ? "var(--accent)" : "var(--border-strong)",
                ...(active ? { background: "var(--accent-soft)", color: "var(--ink)" } : null),
              }}
            >
              {label} <span className="tabular">{counts[value]}</span>
            </button>
          );
        })}
      </div>

      {!hasFindings ? (
        <div
          data-testid="fork-duplicate-clean"
          className="mt-3 flex items-start gap-2 rounded-[var(--radius-sm)] p-3"
          style={{ background: "var(--status-ok-soft)" }}
        >
          <span aria-hidden="true" className="text-[14px] leading-none text-[var(--status-ok)]">
            ✓
          </span>
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-medium text-[var(--ink)]">{copy.cleanTitle}</p>
            <p className="m-0 mt-0.5 text-[12.5px] leading-[1.55] text-[var(--ink-secondary)]">
              {copy.cleanBody}
            </p>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <p
          data-testid="fork-duplicate-empty-filter"
          className="m-0 py-8 text-center text-[13px] text-[var(--ink-muted)]"
        >
          {copy.emptyFilter}
        </p>
      ) : (
        <ul
          data-testid="fork-duplicate-list"
          className="m-0 mt-3 flex list-none flex-col gap-2 p-0"
        >
          {visible.map((finding) => {
            const keepSafe = isSafeRepoFullName(finding.keepFullName);
            const retireSafe = isSafeRepoFullName(finding.retireFullName);
            return (
              <li
                key={finding.id}
                data-testid="fork-duplicate-finding"
                data-finding-id={finding.id}
                data-kind={finding.kind}
                className="card-surface min-w-0 px-4 py-3.5"
              >
                <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
                  <div className="min-w-0" style={{ flex: "1 1 200px" }}>
                    <span className="text-[11.5px] text-[var(--ink-muted)]">{copy.keep}</span>
                    {onInspectRepo && keepSafe ? (
                      <button
                        type="button"
                        aria-label={`${copy.inspect} ${finding.keepFullName}`}
                        title={finding.keepFullName}
                        onClick={() => onInspectRepo(finding.keepFullName)}
                        className="mt-0.5 block max-w-full cursor-pointer border-0 bg-transparent p-0 text-left hover:underline"
                        data-testid="fork-duplicate-keep"
                      >
                        <span className="block min-w-0 font-mono-code text-[13px] [overflow-wrap:anywhere]">
                          {finding.keepFullName}
                        </span>
                      </button>
                    ) : (
                      <span className="mt-0.5 block" data-testid="fork-duplicate-keep">
                        <span className="block min-w-0 font-mono-code text-[13px] [overflow-wrap:anywhere]">
                          {finding.keepFullName}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="min-w-0" style={{ flex: "1 1 200px" }}>
                    <span className="text-[11.5px] text-[var(--ink-muted)]">{copy.retire}</span>
                    {onInspectRepo && retireSafe ? (
                      <button
                        type="button"
                        aria-label={`${copy.inspect} ${finding.retireFullName}`}
                        title={finding.retireFullName}
                        onClick={() => onInspectRepo(finding.retireFullName)}
                        className="mt-0.5 block max-w-full cursor-pointer border-0 bg-transparent p-0 text-left hover:underline"
                        data-testid="fork-duplicate-retire"
                      >
                        <span className="block min-w-0 font-mono-code text-[13px] [overflow-wrap:anywhere]">
                          {finding.retireFullName}
                        </span>
                      </button>
                    ) : (
                      <span className="mt-0.5 block" data-testid="fork-duplicate-retire">
                        <span className="block min-w-0 font-mono-code text-[13px] [overflow-wrap:anywhere]">
                          {finding.retireFullName}
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
                  <span
                    className="badge-subtle min-w-0 max-w-full [overflow-wrap:anywhere]"
                    style={{ whiteSpace: "normal" }}
                    data-testid="fork-duplicate-signal"
                  >
                    {finding.sharedSignal}
                  </span>
                  <span
                    className="badge-subtle shrink-0"
                    data-testid="fork-duplicate-kind"
                    data-kind={finding.kind}
                  >
                    {KIND_ORDER.includes(finding.kind)
                      ? copy.kind[finding.kind]
                      : copy.kind.shared_homepage}
                  </span>
                </div>

                <p
                  data-testid="fork-duplicate-reason"
                  className="m-0 mt-1.5 text-[12.5px] leading-[1.55] text-[var(--ink-secondary)] [overflow-wrap:anywhere]"
                >
                  {finding.reasonText}
                </p>

                <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-2">
                  {onRetireRepo ? (
                    <button
                      type="button"
                      aria-label={`${copy.retireAction}: ${finding.retireFullName}`}
                      disabled={!retireSafe}
                      onClick={() => {
                        if (retireSafe) onRetireRepo(finding.retireFullName, finding.id);
                      }}
                      className="btn-secondary shrink-0"
                      style={{ padding: "5px 10px", fontSize: 12.5 }}
                      data-testid="fork-duplicate-retire-action"
                    >
                      {copy.retireAction}
                    </button>
                  ) : null}
                  {onDismissFinding ? (
                    <button
                      type="button"
                      aria-label={`${copy.dismiss}: ${finding.keepFullName}`}
                      onClick={() => onDismissFinding(finding.id)}
                      className="btn-ghost shrink-0"
                      style={{ padding: "5px 10px", fontSize: 12.5 }}
                      data-testid="fork-duplicate-dismiss"
                    >
                      {copy.dismiss}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * Suggests which starred projects can be retired, with the reason spelled out.
 *
 * The panel never decides anything on its own: every action is handed to the host.
 */
export const ForkDuplicateAuditPanel = memo(ForkDuplicateAuditPanelInner);
export default ForkDuplicateAuditPanel;
