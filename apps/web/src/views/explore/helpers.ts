import type { MemoryBoost, SupportedLocale, Tastemaker } from "@asterism/core";
import { t, type MessageKey } from "../../i18n";
import type { UnifiedRow } from "./types";

export const TIME_PRESETS: Array<{ labelKey: MessageKey; days: number | null }> = [
  { labelKey: "explore.time.7d", days: 7 },
  { labelKey: "explore.time.30d", days: 30 },
  { labelKey: "explore.time.90d", days: 90 },
  { labelKey: "explore.time.all", days: null },
];

export function formatVelocityRate(starsPerDay: number): string {
  if (starsPerDay >= 100) return Math.round(starsPerDay).toLocaleString();
  if (starsPerDay >= 10) return String(Math.round(starsPerDay));
  return starsPerDay.toFixed(1);
}

export type MemoryBoostKind = "prefer" | "avoid" | "other";

/**
 * Core reports a memory boost as data (`{ kind, labels }`), never as a localized string.
 * Older persisted payloads still carry the legacy "<prefix>：<label>" form, so both shapes are
 * accepted here and normalised into one `{ kind, label }` view for presentation.
 */
const AVOID_PREFIXES = ["降權", "降权", "Downranked", "優先度低下", "优先度低下", "비중 낮춤"];
const PREFER_PREFIXES = ["符合偏好", "Boosted", "優先", "优先", "선호"];

/** Label list separator: CJK locales use "、", others use ", ". */
export function joinMemoryBoostLabels(locale: SupportedLocale, labels: string[]): string {
  const separator = locale === "en" || locale === "ko" ? ", " : "、";
  return labels.map((l) => l.trim()).filter((l) => l.length > 0).join(separator);
}

export function parseMemoryBoost(raw: MemoryBoost | string): { kind: MemoryBoostKind; label: string } {
  if (typeof raw !== "string") {
    const labels = (raw.labels ?? []).map((l) => String(l ?? "").trim()).filter(Boolean);
    return { kind: raw.kind, label: labels.join("、") };
  }
  const text = raw.trim();
  const match = /^([^:：]{1,16})\s*[:：]\s*(.*)$/s.exec(text);
  if (match) {
    const prefix = match[1].trim();
    const label = match[2].trim();
    if (AVOID_PREFIXES.includes(prefix)) return { kind: "avoid", label };
    if (PREFER_PREFIXES.includes(prefix)) return { kind: "prefer", label };
  }
  return { kind: "other", label: text };
}

export function formatMemoryBoostLabel(
  locale: SupportedLocale,
  raw: MemoryBoost | string,
): string {
  if (typeof raw !== "string") {
    const label = joinMemoryBoostLabels(locale, raw.labels ?? []);
    if (!label) return "";
    return t(locale, raw.kind === "avoid" ? "explore.memoryAvoid" : "explore.memoryPrefer", {
      label,
    });
  }
  const parsed = parseMemoryBoost(raw);
  if (parsed.kind === "prefer") return t(locale, "explore.memoryPrefer", { label: parsed.label });
  if (parsed.kind === "avoid") return t(locale, "explore.memoryAvoid", { label: parsed.label });
  return raw;
}

/** Local clock label for a GitHub rate-limit reset timestamp (null when unavailable). */
export function formatRetryClock(retryAtIso: string | null | undefined, locale: SupportedLocale): string | null {
  if (!retryAtIso) return null;
  const date = new Date(retryAtIso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
}

/** Initial number of rows mounted per list, and the page size of "show more". */
export const ROW_PAGE_SIZE = 80;

/**
 * Selection index must always point at a mounted row. An empty list has no valid
 * index, so it is represented by 0 and never moved.
 */
export function clampSelectedIndex(index: number, mountedCount: number): number {
  if (mountedCount <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.trunc(index), 0), mountedCount - 1);
}

/**
 * Next index for J / K navigation. An empty list must not move the selection
 * (which would otherwise produce -1).
 */
export function nextSelectedIndex(current: number, total: number, delta: number): number {
  if (total <= 0) return 0;
  return clampSelectedIndex(current + delta, total);
}

export interface KeyTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
  getAttribute?: (name: string) => string | null;
}

const TEXT_ENTRY_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const INTERACTIVE_SELECTOR =
  'button, a, summary, [role="tab"], [role="slider"], select, input, textarea, [role="dialog"]';

/** Elements that consume plain typing (list shortcuts must never fire there). */
export function isTextEntryTarget(target: KeyTargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.tagName && TEXT_ENTRY_TAGS.has(target.tagName.toUpperCase())) return true;
  return Boolean(target.isContentEditable);
}

/** Elements where Enter already means "activate me", so it must not open the drawer. */
export function isInteractiveTarget(target: KeyTargetLike | null | undefined): boolean {
  if (!target || typeof target.closest !== "function") return false;
  return Boolean(target.closest(INTERACTIVE_SELECTOR));
}

/**
 * Resolves the repository that owns the focused element.
 *
 * Rows expose `data-repo`, so a button inside row N resolves to row N (not to the
 * keyboard-selected row). Returns null when the focus sits outside any row.
 */
export function resolveFocusedRepo(
  target: KeyTargetLike | null | undefined,
  rows: UnifiedRow[],
): string | null {
  if (!target || typeof target.closest !== "function") return null;
  const owner = target.closest("[data-repo]") as KeyTargetLike | null;
  const repo = owner?.getAttribute?.("data-repo") ?? null;
  if (!repo) return null;
  return rows.some((row) => row.repoFullName === repo) ? repo : null;
}

/**
 * Arrow keys are only captured when the focus is not on an interactive control,
 * so buttons, links and selects keep their native arrow-key behaviour.
 */
export function shouldCaptureArrowKeys(target: KeyTargetLike | null | undefined): boolean {
  return !isInteractiveTarget(target);
}

/**
 * Roving tab index for the row controls.
 *
 * Only the currently selected row keeps its controls in the tab order; every other
 * row is reached with J / K (or the arrow keys) and then with Tab. This keeps the
 * total number of tab stops constant instead of growing with the number of rows,
 * while keyboard users who do not know the shortcuts can still reach every action.
 */
export function rowTabIndex(isSelected: boolean): 0 | -1 {
  return isSelected ? 0 : -1;
}

/** Known avatar addresses by lower-case login; the avatar component falls back without one. */
export function collectAvatarUrls(
  tastemakers: readonly Tastemaker[] | undefined,
): ReadonlyMap<string, string> {
  const urls = new Map<string, string>();
  for (const person of tastemakers ?? []) {
    if (person.avatarUrl) urls.set(person.login.toLowerCase(), person.avatarUrl);
  }
  return urls;
}

export function collectAvailableLanguages(rows: UnifiedRow[]): string[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.repo.language) {
      counts.set(r.repo.language, (counts.get(r.repo.language) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([lang]) => lang);
}

/** Normalised lookup set for `state.newRepoKeys` (repo slugs compare case-insensitively). */
export function buildNewRepoKeySet(keys?: readonly string[] | null): Set<string> {
  const out = new Set<string>();
  for (const key of keys ?? []) {
    const norm = key.trim().toLowerCase();
    if (norm) out.add(norm);
  }
  return out;
}

export function filterVisibleRows(
  rows: UnifiedRow[],
  language: string,
  query: string,
  onlyNewKeys?: Set<string> | null,
  curator = "",
): UnifiedRow[] {
  const who = curator.toLowerCase();
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (language && row.repo.language !== language) return false;
    if (who && !row.starredBy.some((star) => star.login.toLowerCase() === who)) return false;
    if (onlyNewKeys && !onlyNewKeys.has(row.repoFullName.toLowerCase())) return false;
    if (!q) return true;
    const hay =
      `${row.repoFullName} ${row.summary ?? ""} ${row.repo.description} ${row.repo.topics.join(" ")} ${row.starredBy.map((s) => s.login).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
}

export function collectMissingSummaryRepos(rows: UnifiedRow[]): string[] {
  return rows.filter((r) => !r.summary).map((r) => r.repoFullName);
}
