/**
 * Stack manifest dialog: what a project actually depends on, next to what is already starred.
 *
 * The developer pastes or picks a `package.json`, `Cargo.toml`, `pyproject.toml` or `go.mod`
 * and the dialog reports three things: the dependencies that are already starred in the library
 * (with a coverage bar), the dependencies that point at archived repositories (a real risk), and
 * the dependencies nobody tracks yet.
 *
 * Everything is parsed on this machine. The manifest never leaves the browser tab: the dialog only
 * hands the text to the caller-provided analyzer, and a built-in fallback analyzer keeps working
 * when no analyzer is wired up. The report shapes are declared here as plain data types so the
 * dialog stays independent of the core engine module.
 *
 * Untrusted manifest text is rendered as React text nodes. Repository names are validated before
 * they are handed to the caller. The five-locale copy lives here, so the global bundle stays as is.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle,
  Lock,
  MagnifyingGlass,
  Package,
  ShieldWarning,
  Warning,
  X,
} from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";

/* -------------------------------------------------------------------------- */
/* Data shapes (plain data only, no engine import)                            */
/* -------------------------------------------------------------------------- */

export type ManifestEcosystem = "npm" | "cargo" | "python" | "go" | "unknown";

export interface StackParsedDependencyView {
  name: string;
  normalizedKey: string;
  versionSpec: string | null;
  section: "dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies";
  ecosystem: ManifestEcosystem;
  inferredGitHubFullName?: string | null;
}

export interface StackMatchItemView {
  dependency: StackParsedDependencyView;
  repoFullName: string;
  matchConfidence: "exact_github" | "exact_name" | "scoped_name" | "normalized_name";
  archived: boolean;
}

export interface StackManifestReportView {
  ecosystem: ManifestEcosystem;
  totalDependencies: number;
  matchedInLibrary: readonly StackMatchItemView[];
  untrackedDependencies: readonly StackParsedDependencyView[];
  archivedInStack: readonly StackMatchItemView[];
  coveragePercent: number;
  truncated: boolean;
  parseError: string | null;
  summaryText?: string;
}

export interface StackManifestModalProps {
  open: boolean;
  locale?: string;
  onAnalyzeManifest?: (content: string, filenameHint?: string) => StackManifestReportView;
  onOpenRepo?: (fullName: string) => void;
  /** Without it, untracked dependencies are listed but have no search button. */
  onSearchUntracked?: (dependencyName: string, ecosystem: ManifestEcosystem) => void;
  /** Offers a software bill of materials for the report on screen. Without it there is no button. */
  onExportSbom?: (report: StackManifestReportView) => void;
  onClose: () => void;
}

/** The section buckets a dependency can fall into. */
export type StackDependencySection = StackParsedDependencyView["section"];
/** How sure the matcher is that a dependency is the starred repository. */
export type StackMatchConfidence = StackMatchItemView["matchConfidence"];

/* -------------------------------------------------------------------------- */
/* Limits                                                                     */
/* -------------------------------------------------------------------------- */

/** A manifest bigger than this is refused with a friendly warning, never a crash. */
export const STACK_MANIFEST_MAX_BYTES = 512 * 1024;
/** Dependency rows kept in a report; the rest are counted but not listed. */
export const STACK_MANIFEST_MAX_DEPENDENCIES = 400;

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const STACK_MANIFACT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type StackManifestLocale = (typeof STACK_MANIFACT_LOCALES)[number];

export interface StackManifestStrings {
  title: string;
  close: string;
  /** The privacy promise, shown in the header of every locale. */
  privacy: string;
  pasteLabel: string;
  pastePlaceholder: string;
  fileLabel: string;
  analyze: string;
  exportSbom: string;
  /** Shown before anything was analyzed. */
  idle: string;
  summaryLabel: string;
  ecosystemLabel: string;
  coverageLabel: string;
  totalLabel: string;
  matchedLabel: string;
  archivedLabel: string;
  untrackedLabel: string;
  truncatedNotice: string;
  versionLabel: string;
  archivedBadge: string;
  safeBadge: string;
  tabsLabel: string;
  tabMatched: string;
  tabArchived: string;
  tabUntracked: string;
  matchedEmpty: string;
  archivedEmpty: string;
  untrackedEmpty: string;
  archivedBanner: (count: number) => string;
  openRepo: (name: string) => string;
  searchUntracked: (name: string) => string;
  ecosystems: Record<ManifestEcosystem, string>;
  sections: Record<StackDependencySection, string>;
  confidence: Record<StackMatchConfidence, string>;
  errors: Record<string, string>;
}

export const STACK_MANIFEST_STRINGS: Record<StackManifestLocale, StackManifestStrings> = {
  "zh-TW": {
    title: "技術棧清單比對",
    close: "關閉技術棧清單比對",
    privacy: "100% 本機解析，檔案絕不上傳雲端",
    pasteLabel: "貼上技術棧清單內容",
    pastePlaceholder: "貼上 package.json、Cargo.toml、pyproject.toml 或 go.mod 的內容",
    fileLabel: "選擇本機檔案",
    analyze: "分析技術棧",
    exportSbom: "匯出 SBOM",
    idle: "貼上或選擇技術棧清單後，按「分析技術棧」開始比對。",
    summaryLabel: "比對摘要",
    ecosystemLabel: "生態系",
    coverageLabel: "星標覆蓋率",
    totalLabel: "依賴總數",
    matchedLabel: "已星標匹配",
    archivedLabel: "已封存風險",
    untrackedLabel: "尚未追蹤",
    truncatedNotice: "依賴數量太多，僅顯示前幾筆。",
    versionLabel: "版本",
    archivedBadge: "已封存",
    safeBadge: "安全",
    tabsLabel: "比對結果分頁",
    tabMatched: "已星標匹配",
    tabArchived: "已封存風險",
    tabUntracked: "尚未追蹤",
    matchedEmpty: "這份技術棧還沒有對應到任何星標專案。",
    archivedEmpty: "沒有偵測到已封存的依賴，這份技術棧是安全的。",
    untrackedEmpty: "所有依賴都已經在追蹤中了。",
    archivedBanner: (count) => `偵測到 ${count} 個已封存的依賴，你的專案正在依賴已停止維護的 repo。`,
    openRepo: (name) => `開啟 ${name}`,
    searchUntracked: (name) => `搜尋並追蹤 ${name}`,
    ecosystems: { npm: "npm", cargo: "Cargo", python: "Python", go: "Go", unknown: "未辨識" },
    sections: {
      dependencies: "正式依賴",
      devDependencies: "開發依賴",
      optionalDependencies: "選用依賴",
      peerDependencies: "同儕依賴",
    },
    confidence: {
      exact_github: "GitHub 完全符合",
      exact_name: "名稱完全符合",
      scoped_name: "套件範圍符合",
      normalized_name: "正規化後符合",
    },
    errors: {
      empty_input: "內容是空的，請先貼上或選擇檔案。",
      invalid_json: "這份 JSON 解析失敗，請確認貼上的內容是完整的清單。",
      invalid_toml: "這份 TOML 解析失敗，請確認貼上的內容是完整的清單。",
      not_a_manifest: "找不到可辨識的依賴欄位，請確認貼的是 package.json、Cargo.toml、pyproject.toml 或 go.mod。",
      unreadable_file: "無法讀取這個檔案，請換一個檔案試試。",
      analysis_failed: "分析失敗，請確認貼上的內容格式正確後再試一次。",
      too_large: "檔案超過 512 KiB 上限，請改貼內容或選擇較小的檔案。",
    },
  },
  "zh-CN": {
    title: "技术栈清单比对",
    close: "关闭技术栈清单比对",
    privacy: "100% 本机解析，文件绝不上传云端",
    pasteLabel: "粘贴技术栈清单内容",
    pastePlaceholder: "粘贴 package.json、Cargo.toml、pyproject.toml 或 go.mod 的内容",
    fileLabel: "选择本地文件",
    analyze: "分析技术栈",
    exportSbom: "导出 SBOM",
    idle: "粘贴或选择技术栈清单后，按「分析技术栈」开始比对。",
    summaryLabel: "比对摘要",
    ecosystemLabel: "生态系",
    coverageLabel: "星标覆盖率",
    totalLabel: "依赖总数",
    matchedLabel: "已星标匹配",
    archivedLabel: "已封存风险",
    untrackedLabel: "尚未追踪",
    truncatedNotice: "依赖太多，仅显示前几笔。",
    versionLabel: "版本",
    archivedBadge: "已封存",
    safeBadge: "安全",
    tabsLabel: "比对结果分页",
    tabMatched: "已星标匹配",
    tabArchived: "已封存风险",
    tabUntracked: "尚未追踪",
    matchedEmpty: "这份技术栈还没有对应到任何星标项目。",
    archivedEmpty: "没有检测到已封存的依赖，这份技术栈是安全的。",
    untrackedEmpty: "所有依赖都已经在追踪中了。",
    archivedBanner: (count) => `检测到 ${count} 个已封存的依赖，你的项目正在依赖已停止维护的 repo。`,
    openRepo: (name) => `打开 ${name}`,
    searchUntracked: (name) => `搜索并追踪 ${name}`,
    ecosystems: { npm: "npm", cargo: "Cargo", python: "Python", go: "Go", unknown: "未识别" },
    sections: {
      dependencies: "正式依赖",
      devDependencies: "开发依赖",
      optionalDependencies: "可选依赖",
      peerDependencies: "同侪依赖",
    },
    confidence: {
      exact_github: "GitHub 完全匹配",
      exact_name: "名称完全匹配",
      scoped_name: "包范围匹配",
      normalized_name: "规范化后匹配",
    },
    errors: {
      empty_input: "内容是空的，请先粘贴或选择文件。",
      invalid_json: "这份 JSON 解析失败，请确认粘贴的内容是完整的清单。",
      invalid_toml: "这份 TOML 解析失败，请确认粘贴的内容是完整的清单。",
      not_a_manifest: "找不到可识别的依赖字段，请确认粘贴的是 package.json、Cargo.toml、pyproject.toml 或 go.mod。",
      unreadable_file: "无法读取这个文件，请换一个文件试试。",
      analysis_failed: "分析失败，请确认粘贴的内容格式正确后再试一次。",
      too_large: "文件超过 512 KiB 上限，请改粘贴内容或选择更小的文件。",
    },
  },
  en: {
    title: "Stack manifest match",
    close: "Close stack manifest match",
    privacy: "100% local parsing, files never reach the cloud",
    pasteLabel: "Paste manifest content",
    pastePlaceholder: "Paste the content of a package.json, Cargo.toml, pyproject.toml or go.mod",
    fileLabel: "Choose a local file",
    analyze: "Analyze stack",
    exportSbom: "Export SBOM",
    idle: "Paste or pick a manifest, then press Analyze stack to start matching.",
    summaryLabel: "Match summary",
    ecosystemLabel: "Ecosystem",
    coverageLabel: "Star coverage",
    totalLabel: "Dependencies",
    matchedLabel: "Matched in library",
    archivedLabel: "Archived in stack",
    untrackedLabel: "Untracked",
    truncatedNotice: "Too many dependencies, only the first ones are listed.",
    versionLabel: "Version",
    archivedBadge: "Archived",
    safeBadge: "Safe",
    tabsLabel: "Match result tabs",
    tabMatched: "Matched in library",
    tabArchived: "Archived in stack",
    tabUntracked: "Untracked dependencies",
    matchedEmpty: "This stack does not map to any starred repository yet.",
    archivedEmpty: "No archived dependency found. This stack is safe.",
    untrackedEmpty: "Every dependency is already tracked.",
    archivedBanner: (count) =>
      `${count} archived ${count === 1 ? "dependency" : "dependencies"} found. Your project depends on unmaintained repos.`,
    openRepo: (name) => `Open ${name}`,
    searchUntracked: (name) => `Search and track ${name}`,
    ecosystems: { npm: "npm", cargo: "Cargo", python: "Python", go: "Go", unknown: "Unknown" },
    sections: {
      dependencies: "Dependencies",
      devDependencies: "Dev dependencies",
      optionalDependencies: "Optional dependencies",
      peerDependencies: "Peer dependencies",
    },
    confidence: {
      exact_github: "Exact GitHub match",
      exact_name: "Exact name match",
      scoped_name: "Scoped package match",
      normalized_name: "Normalized name match",
    },
    errors: {
      empty_input: "The content is empty. Paste a manifest or pick a file first.",
      invalid_json: "This JSON could not be parsed. Check that the pasted content is a complete manifest.",
      invalid_toml: "This TOML could not be parsed. Check that the pasted content is a complete manifest.",
      not_a_manifest:
        "No dependency field was recognized. Make sure this is a package.json, Cargo.toml, pyproject.toml or go.mod.",
      unreadable_file: "This file could not be read. Try a different one.",
      analysis_failed: "The analysis failed. Check that the pasted content is valid and try again.",
      too_large: "The file is over the 512 KiB limit. Paste the content or pick a smaller file.",
    },
  },
  ja: {
    title: "技術スタックの照合",
    close: "技術スタックの照合を閉じる",
    privacy: "100% ローカル解析、ファイルはクラウドに送信されません",
    pasteLabel: "マニフェストの内容を貼り付け",
    pastePlaceholder: "package.json、Cargo.toml、pyproject.toml、go.mod の内容を貼り付け",
    fileLabel: "ローカルファイルを選ぶ",
    analyze: "スタックを解析",
    exportSbom: "SBOM を書き出す",
    idle: "マニフェストを貼り付けるか選択し、「スタックを解析」で照合を開始します。",
    summaryLabel: "照合サマリー",
    ecosystemLabel: "エコシステム",
    coverageLabel: "スターカバレッジ",
    totalLabel: "依存関係数",
    matchedLabel: "ライブラリに一致",
    archivedLabel: "アーカイブ済みリスク",
    untrackedLabel: "未追跡",
    truncatedNotice: "依存関係が多すぎるため、最初のみ表示しています。",
    versionLabel: "バージョン",
    archivedBadge: "アーカイブ済み",
    safeBadge: "安全",
    tabsLabel: "照合結果タブ",
    tabMatched: "ライブラリに一致",
    tabArchived: "アーカイブ済みリスク",
    tabUntracked: "未追跡の依存関係",
    matchedEmpty: "このスタックはまだスター済みのリポジトリに対応していません。",
    archivedEmpty: "アーカイブ済みの依存関係はありません。このスタックは安全です。",
    untrackedEmpty: "すべての依存関係がすでに追跡されています。",
    archivedBanner: (count) => `アーカイブ済みの依存関係が ${count} 件あります。保守されていない repo に依存しています。`,
    openRepo: (name) => `${name} を開く`,
    searchUntracked: (name) => `${name} を検索して追跡`,
    ecosystems: { npm: "npm", cargo: "Cargo", python: "Python", go: "Go", unknown: "不明" },
    sections: {
      dependencies: "実行時依存",
      devDependencies: "開発時依存",
      optionalDependencies: "任意依存",
      peerDependencies: "ピア依存",
    },
    confidence: {
      exact_github: "GitHub 完全一致",
      exact_name: "名前完全一致",
      scoped_name: "スコープ一致",
      normalized_name: "正規化一致",
    },
    errors: {
      empty_input: "内容が空です。マニフェストを貼り付けるかファイルを選んでください。",
      invalid_json: "この JSON を解析できません。貼り付けた内容が完全なマニフェストか確認してください。",
      invalid_toml: "この TOML を解析できません。貼り付けた内容が完全なマニフェストか確認してください。",
      not_a_manifest:
        "依存関係のフィールドが見つかりません。package.json、Cargo.toml、pyproject.toml、go.mod のいずれかを確認してください。",
      unreadable_file: "このファイルを読み込めませんでした。別のファイルをお試しください。",
      analysis_failed: "解析に失敗しました。貼り付けた内容的形式を確認して再度お試しください。",
      too_large: "ファイルが 512 KiB の上限を超えています。内容を貼り付けるか、より小さいファイルを選んでください。",
    },
  },
  ko: {
    title: "기술 스택 매니페스트 대조",
    close: "기술 스택 매니페스트 대조 닫기",
    privacy: "100% 로컬에서 파싱, 파일은 클라우드로 올라가지 않습니다",
    pasteLabel: "매니페스트 내용 붙여넣기",
    pastePlaceholder: "package.json, Cargo.toml, pyproject.toml 또는 go.mod 내용을 붙여넣으세요",
    fileLabel: "로컬 파일 선택",
    analyze: "스택 분석",
    exportSbom: "SBOM 내보내기",
    idle: "매니페스트를 붙여넣거나 선택한 뒤 「스택 분석」으로 대조를 시작하세요.",
    summaryLabel: "대조 요약",
    ecosystemLabel: "생태계",
    coverageLabel: "스타 커버리지",
    totalLabel: "의존성 수",
    matchedLabel: "라이브러리 일치",
    archivedLabel: "보관됨 위험",
    untrackedLabel: "미추적",
    truncatedNotice: "의존성이 너무 많아 앞부분만 표시합니다.",
    versionLabel: "버전",
    archivedBadge: "보관됨",
    safeBadge: "안전",
    tabsLabel: "대조 결과 탭",
    tabMatched: "라이브러리 일치",
    tabArchived: "보관됨 위험",
    tabUntracked: "미추적 의존성",
    matchedEmpty: "이 스택은 아직 스타된 리포지토리와 대응되지 않습니다.",
    archivedEmpty: "보관된 의존성이 없습니다. 이 스택은 안전합니다.",
    untrackedEmpty: "모든 의존성이 이미 추적 중입니다.",
    archivedBanner: (count) => `보관된 의존성 ${count}건을 찾았습니다. 유지보수되지 않는 repo에 의존하고 있습니다.`,
    openRepo: (name) => `${name} 열기`,
    searchUntracked: (name) => `${name} 검색 후 추적`,
    ecosystems: { npm: "npm", cargo: "Cargo", python: "Python", go: "Go", unknown: "알 수 없음" },
    sections: {
      dependencies: "런타임 의존성",
      devDependencies: "개발 의존성",
      optionalDependencies: "선택 의존성",
      peerDependencies: "피어 의존성",
    },
    confidence: {
      exact_github: "GitHub 정확히 일치",
      exact_name: "이름 정확히 일치",
      scoped_name: "스코프 일치",
      normalized_name: "정규화 후 일치",
    },
    errors: {
      empty_input: "내용이 비어 있습니다. 매니페스트를 붙여넣거나 파일을 선택하세요.",
      invalid_json: "이 JSON을 해석할 수 없습니다. 붙여넣은 내용이 온전한 매니페스트인지 확인하세요.",
      invalid_toml: "이 TOML을 해석할 수 없습니다. 붙여넣은 내용이 온전한 매니페스트인지 확인하세요.",
      not_a_manifest:
        "의존성 필드를 찾지 못했습니다. package.json, Cargo.toml, pyproject.toml, go.mod 중 하나인지 확인하세요.",
      unreadable_file: "이 파일을 읽지 못했습니다. 다른 파일을 사용해 보세요.",
      analysis_failed: "분석에 실패했습니다. 붙여넣은 내용의 형식을 확인한 뒤 다시 시도하세요.",
      too_large: "파일이 512 KiB 한도를 넘었습니다. 내용을 붙여넣거나 더 작은 파일을 선택하세요.",
    },
  },
};

/** Unknown locales fall back to English. */
export function resolveStackManifestLocale(locale?: string | null): StackManifestLocale {
  return STACK_MANIFACT_LOCALES.find((known) => known === locale) ?? "en";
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
const REPO_FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9-_.]{0,99}\/[A-Za-z0-9][A-Za-z0-9-_.]{0,99}$/;

/** True when the name can safely be treated as `owner/repo`. */
export function isSafeRepoFullName(fullName: string | null | undefined): fullName is string {
  if (!fullName || typeof fullName !== "string") return false;
  if (!REPO_FULL_NAME.test(fullName)) return false;
  const [owner, repo] = fullName.split("/");
  if (!owner || !repo) return false;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  return true;
}

/** Clamps a percentage into 0..100 and turns anything unusable into 0. */
export function clampCoveragePercent(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 100) return 100;
  return value;
}

/** Byte length of a string, without building a Blob when the length settles it. */
export function stackManifestByteLength(text: string): number {
  if (text.length > STACK_MANIFEST_MAX_BYTES) return text.length;
  if (text.length * 3 <= STACK_MANIFEST_MAX_BYTES) return text.length;
  return new Blob([text]).size;
}

/* -------------------------------------------------------------------------- */
/* Local fallback analyzer                                                    */
/* -------------------------------------------------------------------------- */

const NPM_SECTIONS: readonly StackDependencySection[] = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

/** PEP 503 normalization: lowercase, and every run of `-` `_` `.` becomes one dash. */
function normalizePythonName(name: string): string {
  return name.trim().toLowerCase().replace(/[-_.]+/g, "-");
}

/** Crate names use underscores; the ecosystem treats a dash as the same crate. */
function normalizeCargoName(name: string): string {
  return name.trim().toLowerCase().replace(/_/g, "-");
}

/** npm keeps the scope but drops the leading at-sign. */
function normalizeNpmName(name: string): string {
  const trimmed = name.trim().toLowerCase();
  return trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
}

/** A go module path without its host and without the major version suffix. */
function normalizeGoModule(path: string): string {
  let value = path.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, "");
  const slash = value.indexOf("/");
  if (slash > 0 && value.slice(0, slash).includes(".")) value = value.slice(slash + 1);
  value = value.replace(/\/v\d+$/, "");
  return value;
}

/** Extracts `owner/repo` from a git URL, when the URL points at GitHub. */
function githubFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i.exec(url);
  if (!match) return null;
  const candidate = `${match[1]}/${match[2].replace(/\.git$/, "")}`;
  return isSafeRepoFullName(candidate) ? candidate : null;
}

/** Guesses the repository a dependency points at, without contacting anything. */
export function inferGitHubFullName(
  name: string,
  versionSpec: string | null,
  ecosystem: ManifestEcosystem,
): string | null {
  const spec = versionSpec ?? "";
  if (ecosystem === "npm") {
    if (/^github:/i.test(spec)) {
      const candidate = spec.replace(/^github:/i, "").split("#")[0];
      return isSafeRepoFullName(candidate) ? candidate : null;
    }
    const fromUrl = githubFromUrl(spec);
    if (fromUrl) return fromUrl;
    if (name.includes("/") && !name.startsWith("@")) {
      const candidate = name.replace(/^@/, "");
      return isSafeRepoFullName(candidate) ? candidate : null;
    }
    return null;
  }
  if (ecosystem === "cargo") {
    const fromUrl = githubFromUrl(spec);
    if (fromUrl) return fromUrl;
    return null;
  }
  if (ecosystem === "python") {
    const fromUrl = githubFromUrl(spec);
    if (fromUrl) return fromUrl;
    return null;
  }
  if (ecosystem === "go") {
    const trimmed = name.trim();
    if (!/^github\.com\//i.test(trimmed)) return null;
    const candidate = trimmed.replace(/^github\.com\//i, "").replace(/\/v\d+$/, "");
    return isSafeRepoFullName(candidate) ? candidate : null;
  }
  return null;
}

/** Detects the ecosystem from the file name first, then from the shape of the content. */
export function detectManifestEcosystem(content: string, filenameHint?: string | null): ManifestEcosystem {
  const fileName = (filenameHint ?? "").trim().split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (fileName === "package.json") return "npm";
  if (fileName === "cargo.toml") return "cargo";
  if (fileName === "pyproject.toml") return "python";
  if (fileName === "go.mod") return "go";
  const text = content ?? "";
  if (/^\s*\{/.test(text)) return "npm";
  if (/^\s*\[\s*(project|tool\.(poetry|setuptools|hatch)|dependency-groups)\b/m.test(text)) return "python";
  if (/^\s*\[\s*(package|dependencies|dev-dependencies|build-dependencies)\b/m.test(text)) return "cargo";
  if (/^\s*module\s+\S+/m.test(text) && /^\s*require\b/m.test(text)) return "go";
  return "unknown";
}

interface TomlEntry {
  table: string;
  key: string;
  value: string;
}

/** Removes a trailing comment that is not inside a quoted string. */
function stripTomlComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quote) {
      if (char === "\\") {
        i += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "#") return line.slice(0, i);
  }
  return line;
}

/** True when every bracket in the fragment is closed. */
function bracketsBalanced(text: string): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === "\\") {
        i += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "[" || char === "{") depth += 1;
    if (char === "]" || char === "}") depth -= 1;
  }
  return depth <= 0;
}

/**
 * A small TOML reader: tables, `key = value` lines, inline tables and arrays.
 *
 * It is not a full parser. It reads the handful of shapes a manifest uses, and it never throws:
 * anything it cannot read simply produces no dependency.
 */
export function readTomlEntries(content: string): TomlEntry[] {
  const entries: TomlEntry[] = [];
  let table = "";
  let pendingKey = "";
  let pendingValue = "";

  const flush = (): void => {
    if (pendingKey) entries.push({ table, key: pendingKey, value: pendingValue.trim() });
    pendingKey = "";
    pendingValue = "";
  };

  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (pendingKey) {
      pendingValue += ` ${line}`;
      if (bracketsBalanced(pendingValue)) {
        flush();
      }
      continue;
    }
    if (!line) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      table = header[1].trim();
      continue;
    }
    const equals = line.indexOf("=");
    if (equals < 0) continue;
    const key = line
      .slice(0, equals)
      .trim()
      .replace(/^["']|["']$/g, "");
    const value = stripTomlComment(line.slice(equals + 1)).trim();
    if (!key) continue;
    if (bracketsBalanced(value)) {
      entries.push({ table, key, value });
    } else {
      pendingKey = key;
      pendingValue = value;
    }
  }
  flush();
  return entries;
}

/** The quoted strings inside a TOML array. */
function tomlArrayValues(value: string): string[] {
  const out: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'/g;
  let match = pattern.exec(value);
  while (match) {
    out.push(match[1] ?? match[2] ?? "");
    match = pattern.exec(value);
  }
  return out;
}

/** The version inside a Cargo inline table, when there is one. */
function cargoVersionOf(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    return trimmed.slice(1, -1);
  }
  const version = /version\s*=\s*"([^"]*)"/.exec(trimmed);
  return version ? version[1] : null;
}

/** A git source inside a Cargo inline table. */
function cargoGitOf(value: string): string | null {
  const git = /git\s*=\s*"([^"]*)"/.exec(value);
  return git ? git[1] : null;
}

/** Splits a PEP 508 requirement into its name and the rest. */
function splitPythonRequirement(requirement: string): { name: string; spec: string | null } {
  const trimmed = requirement.trim();
  const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*(.*)$/.exec(trimmed);
  if (!match) return { name: trimmed, spec: null };
  const name = match[1];
  const rest = (match[3] ?? "").trim();
  return { name, spec: rest ? rest : null };
}

/* -------------------------------------------------------------------------- */
/* Fallback analyzer                                                          */
/* -------------------------------------------------------------------------- */

function makeDependency(
  name: string,
  versionSpec: string | null,
  section: StackDependencySection,
  ecosystem: ManifestEcosystem,
  normalizedKey: string,
): StackParsedDependencyView {
  return {
    name,
    normalizedKey,
    versionSpec,
    section,
    ecosystem,
    inferredGitHubFullName: inferGitHubFullName(name, versionSpec, ecosystem),
  };
}

/**
 * Parses a manifest without any library, so the dialog still works when no analyzer is wired up.
 *
 * It only knows the dependency names: without the starred library there is nothing to match
 * against, so every dependency is reported as untracked.
 */
export function analyzeManifestLocally(
  content: string,
  filenameHint?: string | null,
): StackManifestReportView {
  const ecosystem = detectManifestEcosystem(content, filenameHint);
  const text = content ?? "";

  const empty = (parseError: string | null): StackManifestReportView => ({
    ecosystem,
    totalDependencies: 0,
    matchedInLibrary: [],
    untrackedDependencies: [],
    archivedInStack: [],
    coveragePercent: 0,
    truncated: false,
    parseError,
  });

  if (!text.trim()) return empty("empty_input");

  const dependencies: StackParsedDependencyView[] = [];

  if (ecosystem === "npm") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return empty("invalid_json");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return empty("not_a_manifest");
    const record = parsed as Record<string, unknown>;
    for (const section of NPM_SECTIONS) {
      const block = record[section];
      if (typeof block !== "object" || block === null || Array.isArray(block)) continue;
      for (const [name, raw] of Object.entries(block as Record<string, unknown>)) {
        const version = typeof raw === "string" ? raw : null;
        dependencies.push(makeDependency(name, version, section, "npm", normalizeNpmName(name)));
      }
    }
    if (dependencies.length === 0) return empty("not_a_manifest");
  } else if (ecosystem === "cargo" || ecosystem === "python") {
    const entries = readTomlEntries(text);
    if (entries.length === 0) return empty("invalid_toml");
    if (ecosystem === "cargo") {
      for (const entry of entries) {
        const table = entry.table.trim();
        const section: StackDependencySection =
          table === "dev-dependencies" || table === "build-dependencies" ? "devDependencies" : "dependencies";
        if (table !== "dependencies" && table !== "dev-dependencies" && table !== "build-dependencies") continue;
        const version = cargoVersionOf(entry.value) ?? cargoGitOf(entry.value);
        dependencies.push(makeDependency(entry.key, version, section, "cargo", normalizeCargoName(entry.key)));
      }
    } else {
      for (const entry of entries) {
        const table = entry.table.trim();
        if (table === "project" && entry.key === "dependencies") {
          for (const requirement of tomlArrayValues(entry.value)) {
            const { name, spec } = splitPythonRequirement(requirement);
            if (!name) continue;
            dependencies.push(
              makeDependency(name, spec, "dependencies", "python", normalizePythonName(name)),
            );
          }
          continue;
        }
        if (table === "project.optional-dependencies" || table.startsWith("project.optional-dependencies.")) {
          for (const requirement of tomlArrayValues(entry.value)) {
            const { name, spec } = splitPythonRequirement(requirement);
            if (!name) continue;
            dependencies.push(
              makeDependency(name, spec, "optionalDependencies", "python", normalizePythonName(name)),
            );
          }
          continue;
        }
        if (table === "tool.poetry.dependencies" || table === "tool.poetry.dev-dependencies") {
          const section: StackDependencySection =
            table === "tool.poetry.dev-dependencies" ? "devDependencies" : "dependencies";
          const version = cargoVersionOf(entry.value);
          dependencies.push(
            makeDependency(entry.key, version, section, "python", normalizePythonName(entry.key)),
          );
          continue;
        }
        if (table.startsWith("tool.poetry.group.") && table.endsWith(".dependencies")) {
          const version = cargoVersionOf(entry.value);
          dependencies.push(
            makeDependency(entry.key, version, "devDependencies", "python", normalizePythonName(entry.key)),
          );
          continue;
        }
        if (table === "dependency-groups" || table.startsWith("dependency-groups.")) {
          for (const requirement of tomlArrayValues(entry.value)) {
            const { name, spec } = splitPythonRequirement(requirement);
            if (!name) continue;
            dependencies.push(
              makeDependency(name, spec, "devDependencies", "python", normalizePythonName(name)),
            );
          }
        }
      }
    }
    if (dependencies.length === 0) return empty("not_a_manifest");
  } else if (ecosystem === "go") {
    let inRequireBlock = false;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("//")) continue;
      if (line === "require (") {
        inRequireBlock = true;
        continue;
      }
      if (inRequireBlock) {
        if (line === ")") {
          inRequireBlock = false;
          continue;
        }
        const withoutComment = line.split("//")[0].trim();
        const parts = withoutComment.split(/\s+/);
        if (parts.length < 2) continue;
        const [, version] = parts;
        dependencies.push(
          makeDependency(parts[0], version, "dependencies", "go", normalizeGoModule(parts[0])),
        );
        continue;
      }
      const single = /^require\s+(\S+)\s+(\S+)/.exec(line);
      if (single) {
        dependencies.push(
          makeDependency(single[1], single[2], "dependencies", "go", normalizeGoModule(single[1])),
        );
      }
    }
    if (dependencies.length === 0) return empty("not_a_manifest");
  } else {
    return empty("not_a_manifest");
  }

  const truncated = dependencies.length > STACK_MANIFEST_MAX_DEPENDENCIES;
  const listed = truncated ? dependencies.slice(0, STACK_MANIFEST_MAX_DEPENDENCIES) : dependencies;

  return {
    ecosystem,
    totalDependencies: dependencies.length,
    matchedInLibrary: [],
    untrackedDependencies: listed,
    archivedInStack: [],
    coveragePercent: 0,
    truncated,
    parseError: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

type StackTabId = "matched" | "archived" | "untracked";

const TABS: readonly { id: StackTabId; labelKey: "tabMatched" | "tabArchived" | "tabUntracked" }[] = [
  { id: "matched", labelKey: "tabMatched" },
  { id: "archived", labelKey: "tabArchived" },
  { id: "untracked", labelKey: "tabUntracked" },
];

const CHIP = "badge-subtle max-w-full font-mono-code";
const ACTION = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";

function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("unreadable"));
    reader.readAsText(file);
  });
}

export function StackManifestModal({ open, ...rest }: StackManifestModalProps) {
  if (!open) return null;
  // Every opening starts with an empty form and the first tab.
  return <StackManifestPanel key="stack-manifest-panel" {...rest} />;
}

function StackManifestPanel({
  locale,
  onAnalyzeManifest,
  onOpenRepo,
  onSearchUntracked,
  onExportSbom,
  onClose,
}: Omit<StackManifestModalProps, "open">) {
  const activeLocale = resolveStackManifestLocale(locale);
  const t = STACK_MANIFEST_STRINGS[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Partial<Record<StackTabId, HTMLButtonElement | null>>>({});
  const mountedRef = useRef(true);

  const [draft, setDraft] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [report, setReport] = useState<StackManifestReportView | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [tab, setTab] = useState<StackTabId>("matched");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runAnalysis = useCallback(
    (content: string, filenameHint?: string | null): void => {
      if (!content.trim()) {
        setReport(null);
        setErrorCode("empty_input");
        return;
      }
      if (stackManifestByteLength(content) > STACK_MANIFEST_MAX_BYTES) {
        setReport(null);
        setErrorCode("too_large");
        return;
      }
      try {
        const next = onAnalyzeManifest
          ? onAnalyzeManifest(content, filenameHint ?? undefined)
          : analyzeManifestLocally(content, filenameHint ?? null);
        if (!mountedRef.current) return;
        setReport(next);
        setErrorCode(next?.parseError ?? null);
      } catch {
        if (!mountedRef.current) return;
        setReport(null);
        setErrorCode("analysis_failed");
      }
    },
    [onAnalyzeManifest],
  );

  const onFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
      const file = event.target.files?.[0];
      if (!file) return;
      if (file.size > STACK_MANIFEST_MAX_BYTES) {
        setReport(null);
        setErrorCode("too_large");
        return;
      }
      try {
        const text = await readFileText(file);
        if (!mountedRef.current) return;
        setDraft(text);
        setFileName(file.name);
        runAnalysis(text, file.name);
      } catch {
        if (!mountedRef.current) return;
        setReport(null);
        setErrorCode("unreadable_file");
      }
    },
    [runAnalysis],
  );

  const onTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const last = TABS.length - 1;
      let next: number;
      if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
      else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = last;
      else return;
      event.preventDefault();
      const target = TABS[next];
      setTab(target.id);
      tabRefs.current[target.id]?.focus();
    },
    [],
  );

  // The report decides the coverage; a broken number never reaches the bar.
  const coverage = useMemo(
    () => (report ? clampCoveragePercent(report.coveragePercent) : 0),
    [report],
  );

  const matched = report?.matchedInLibrary ?? [];
  const archived = report?.archivedInStack ?? [];
  const untracked = report?.untrackedDependencies ?? [];
  const total = report
    ? Number.isFinite(report.totalDependencies)
      ? Math.max(0, report.totalDependencies)
      : matched.length + untracked.length
    : 0;

  const errorText = errorCode ? (t.errors[errorCode] ?? errorCode) : null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" lang={activeLocale}>
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        data-testid="stack-manifest-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[760px] flex-col overflow-hidden"
      >
        <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-0 border-b border-solid border-[var(--divider)] px-4 py-2 sm:px-6">
          <h2 id={`${id}-title`} className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]">
            {t.title}
          </h2>
          <span
            data-testid="stack-manifest-privacy"
            className="badge-subtle order-last flex max-w-full items-center gap-1 text-[11.5px] sm:order-none"
          >
            <Lock size={12} aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{t.privacy}</span>
          </span>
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
          <section aria-labelledby={`${id}-input`} className="flex flex-col gap-1.5">
            <label
              id={`${id}-input`}
              htmlFor={`${id}-textarea`}
              className="text-[12.5px] font-medium text-[var(--ink-secondary)]"
            >
              {t.pasteLabel}
            </label>
            <textarea
              id={`${id}-textarea`}
              data-testid="stack-manifest-paste"
              value={draft}
              onChange={(event) => {
                setErrorCode(null);
                setDraft(event.target.value);
                // Edited text is no longer that file, so its name says nothing about the format.
                setFileName(null);
              }}
              placeholder={t.pastePlaceholder}
              rows={5}
              spellCheck={false}
              className="field-input w-full resize-y font-mono-code text-[13px]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                id={`${id}-file`}
                data-testid="stack-manifest-file"
                type="file"
                accept=".json,.toml,.mod,application/json"
                onChange={(event) => void onFileChange(event)}
                className="peer sr-only"
              />
              <label
                htmlFor={`${id}-file`}
                className="btn-secondary h-8 max-w-full px-3 text-[12.5px] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent)]"
              >
                <Package size={13} aria-hidden="true" />
                <span className="min-w-0 truncate">{t.fileLabel}</span>
              </label>
              <button
                type="button"
                data-testid="stack-manifest-analyze"
                onClick={() => runAnalysis(draft, fileName)}
                className={`btn-primary ${ACTION}`}
              >
                {t.analyze}
              </button>
            </div>
          </section>

          {errorText ? (
            <div
              role="alert"
              data-testid="stack-manifest-error"
              className="mt-3 flex items-start gap-2 rounded-[var(--radius-md)] border border-solid px-3 py-2.5 text-[12.5px]"
              style={{
                borderColor: "var(--status-danger)",
                background: "var(--status-danger-soft)",
                color: "var(--status-danger)",
              }}
            >
              <Warning size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{errorText}</span>
            </div>
          ) : null}

          {report ? (
            <>
              <section
                aria-label={t.summaryLabel}
                data-testid="stack-manifest-summary"
                className="mt-4 flex flex-col gap-2"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span data-testid="stack-manifest-ecosystem" className="badge-subtle">
                    {t.ecosystems[report.ecosystem]}
                  </span>
                  {report.truncated ? (
                    <span data-testid="stack-manifest-truncated" className="badge-subtle">
                      {t.truncatedNotice}
                    </span>
                  ) : null}
                </div>
                <div
                  role="progressbar"
                  data-testid="stack-manifest-coverage"
                  aria-label={t.coverageLabel}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={coverage}
                  aria-valuetext={`${coverage}%`}
                  className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-active)]"
                >
                  <div
                    className="h-full rounded-full bg-[var(--signal-accent)]"
                    style={{ width: `${coverage}%` }}
                  />
                </div>
                <div className="tabular flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--ink-secondary)]">
                  <span data-testid="stack-manifest-coverage-value">{Math.round(coverage)}%</span>
                  <span data-testid="stack-manifest-total">
                    {t.totalLabel} {total}
                  </span>
                  <span data-testid="stack-manifest-matched-count">
                    {t.matchedLabel} {matched.length}
                  </span>
                  <span data-testid="stack-manifest-archived-count">
                    {t.archivedLabel} {archived.length}
                  </span>
                  <span data-testid="stack-manifest-untracked-count">
                    {t.untrackedLabel} {untracked.length}
                  </span>
                </div>
                {onExportSbom && total > 0 ? (
                  <button
                    type="button"
                    data-testid="stack-manifest-export-sbom"
                    aria-haspopup="dialog"
                    onClick={() => onExportSbom(report)}
                    className="btn-secondary h-8 max-w-full self-start px-3 text-[12.5px] [@media(hover:none)]:h-11"
                  >
                    {t.exportSbom}
                  </button>
                ) : null}
              </section>

              {archived.length > 0 ? (
                <div
                  role="alert"
                  data-testid="stack-manifest-archived-banner"
                  className="mt-3 flex items-start gap-2 rounded-[var(--radius-md)] border border-solid px-3 py-2.5 text-[12.5px]"
                  style={{
                    borderColor: "var(--status-warn)",
                    background: "var(--status-warn-soft)",
                    color: "var(--status-warn)",
                  }}
                >
                  <ShieldWarning size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{t.archivedBanner(archived.length)}</span>
                </div>
              ) : null}

              <div role="tablist" aria-label={t.tabsLabel} className="mt-4 flex flex-wrap gap-1 border-0 border-b border-solid border-[var(--divider)]">
                {TABS.map(({ id: tabId, labelKey }, index) => {
                  const active = tabId === tab;
                  const count =
                    tabId === "matched" ? matched.length : tabId === "archived" ? archived.length : untracked.length;
                  return (
                    <button
                      key={tabId}
                      type="button"
                      role="tab"
                      id={`${id}-tab-${tabId}`}
                      data-testid={`stack-manifest-tab-${tabId}`}
                      aria-selected={active}
                      aria-controls={`${id}-panel-${tabId}`}
                      tabIndex={active ? 0 : -1}
                      ref={(node) => {
                        tabRefs.current[tabId] = node;
                      }}
                      onClick={() => setTab(tabId)}
                      onKeyDown={(event) => onTabKeyDown(event, index)}
                      className="tab-underline flex items-center gap-1.5"
                    >
                      {t[labelKey]}
                      <span className="tabular text-[11px] text-[var(--ink-muted)]">{count}</span>
                    </button>
                  );
                })}
              </div>

              <div
                role="tabpanel"
                id={`${id}-panel-${tab}`}
                aria-labelledby={`${id}-tab-${tab}`}
                data-testid={`stack-manifest-panel-${tab}`}
                tabIndex={0}
                className="mt-3"
              >
                {tab === "matched" ? (
                  matched.length === 0 ? (
                    <p
                      data-testid="stack-manifest-matched-empty"
                      className="m-0 text-[13px] leading-[1.6] text-[var(--ink-muted)]"
                    >
                      {t.matchedEmpty}
                    </p>
                  ) : (
                    <ul data-testid="stack-manifest-matched-list" className="m-0 flex list-none flex-col gap-2 p-0">
                      {matched.map((item) => (
                        <li
                          key={`${item.dependency.section}-${item.repoFullName}-${item.dependency.name}`}
                          data-testid="stack-manifest-matched-item"
                          className="flex flex-col gap-1.5 border-0 border-b border-solid border-[var(--divider)] pb-2.5 last:border-b-0"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              data-testid="stack-manifest-open-repo"
                              onClick={() => {
                                if (!isSafeRepoFullName(item.repoFullName)) return;
                                onOpenRepo?.(item.repoFullName);
                              }}
                              aria-label={t.openRepo(item.repoFullName)}
                              className="btn-ghost h-7 max-w-full [@media(hover:none)]:h-11"
                              style={{ padding: "0 10px", fontSize: 12.5 }}
                            >
                              <span className="min-w-0 font-mono-code [overflow-wrap:anywhere]">
                                {item.repoFullName}
                              </span>
                            </button>
                            <span className={CHIP} style={{ whiteSpace: "normal" }}>
                              {t.confidence[item.matchConfidence]}
                            </span>
                            {item.archived ? (
                              <span data-testid="stack-manifest-archived-badge" className="badge-subtle">
                                {t.archivedBadge}
                              </span>
                            ) : null}
                          </div>
                          <span className="text-[12px] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
                            {item.dependency.name}
                            {item.dependency.versionSpec ? ` · ${t.versionLabel} ${item.dependency.versionSpec}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}

                {tab === "archived" ? (
                  archived.length === 0 ? (
                    <div
                      data-testid="stack-manifest-archived-safe"
                      className="flex items-start gap-2 text-[13px] leading-[1.6] text-[var(--ink-secondary)]"
                    >
                      <CheckCircle size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{t.archivedEmpty}</span>
                    </div>
                  ) : (
                    <ul data-testid="stack-manifest-archived-list" className="m-0 flex list-none flex-col gap-2 p-0">
                      {archived.map((item) => (
                        <li
                          key={`${item.dependency.section}-${item.repoFullName}-${item.dependency.name}`}
                          data-testid="stack-manifest-archived-item"
                          className="flex flex-col gap-1.5 border-0 border-b border-solid border-[var(--divider)] pb-2.5 last:border-b-0"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              data-testid="stack-manifest-open-repo"
                              onClick={() => {
                                if (!isSafeRepoFullName(item.repoFullName)) return;
                                onOpenRepo?.(item.repoFullName);
                              }}
                              aria-label={t.openRepo(item.repoFullName)}
                              className="btn-ghost h-7 max-w-full [@media(hover:none)]:h-11"
                              style={{ padding: "0 10px", fontSize: 12.5 }}
                            >
                              <span className="min-w-0 font-mono-code [overflow-wrap:anywhere]">
                                {item.repoFullName}
                              </span>
                            </button>
                            <span
                              data-testid="stack-manifest-archived-badge"
                              className="badge-subtle"
                              style={{
                                color: "var(--status-warn)",
                                background: "var(--status-warn-soft)",
                              }}
                            >
                              {t.archivedBadge}
                            </span>
                          </div>
                          <span className="text-[12px] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
                            {item.dependency.name}
                            {item.dependency.versionSpec ? ` · ${t.versionLabel} ${item.dependency.versionSpec}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}

                {tab === "untracked" ? (
                  untracked.length === 0 ? (
                    <p
                      data-testid="stack-manifest-untracked-empty"
                      className="m-0 text-[13px] leading-[1.6] text-[var(--ink-muted)]"
                    >
                      {t.untrackedEmpty}
                    </p>
                  ) : (
                    <ul data-testid="stack-manifest-untracked-list" className="m-0 flex list-none flex-col gap-2 p-0">
                      {untracked.map((dependency) => (
                        <li
                          key={`${dependency.ecosystem}-${dependency.section}-${dependency.name}`}
                          data-testid="stack-manifest-untracked-item"
                          className="flex flex-col gap-1.5 border-0 border-b border-solid border-[var(--divider)] pb-2.5 last:border-b-0"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="min-w-0 font-mono-code text-[13px] text-[var(--ink)] [overflow-wrap:anywhere]">
                              {dependency.name}
                            </span>
                            <span className={CHIP} style={{ whiteSpace: "normal" }}>
                              {t.sections[dependency.section]}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {dependency.versionSpec ? (
                              <span className="text-[12px] text-[var(--ink-muted)]">
                                {t.versionLabel} {dependency.versionSpec}
                              </span>
                            ) : null}
                            {onSearchUntracked ? (
                              <button
                                type="button"
                                data-testid="stack-manifest-search-untracked"
                                onClick={() => onSearchUntracked(dependency.name, dependency.ecosystem)}
                                aria-label={t.searchUntracked(dependency.name)}
                                className={`btn-secondary ${ACTION}`}
                                style={{ fontSize: 12.5 }}
                              >
                                <MagnifyingGlass size={13} aria-hidden="true" />
                                {t.searchUntracked(dependency.name)}
                              </button>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
              </div>
            </>
          ) : (
            <p data-testid="stack-manifest-idle" className="m-0 mt-4 text-[13px] leading-[1.6] text-[var(--ink-muted)]">
              {t.idle}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
