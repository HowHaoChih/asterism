import { normalizeLocale, type SupportedLocale } from "@asterism/core";
import { t } from "../i18n";

const LANG_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572a5",
  Rust: "#dea584",
  Go: "#00add8",
  Swift: "#f05138",
  "C#": "#178600",
  "C++": "#f34b7d",
  C: "#555555",
  Vue: "#41b883",
  Svelte: "#ff3e00",
  Shell: "#89e051",
  Java: "#b07219",
  Kotlin: "#a97bff",
  Ruby: "#701516",
  Zig: "#ec915c",
  HTML: "#e34c26",
  CSS: "#563d7c",
};

export function languageColor(lang: string): string {
  return LANG_COLORS[lang] ?? "#8b949e";
}

export function formatStars(n: number): string {
  if (n >= 100_000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function formatShortDate(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

/**
 * "3d ago" / "3 個月前": an age in days, months or years, a few characters wide in every locale.
 * Never a calendar date, so put the full date in a `title`. Empty for an invalid date.
 */
export function compactAge(iso: string, locale: SupportedLocale = "zh-TW"): string {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));
  if (!Number.isFinite(days)) return "";
  const loc = normalizeLocale(locale, "zh-TW");
  if (days < 1) return new Intl.RelativeTimeFormat(loc, { numeric: "auto" }).format(0, "day");
  const format = new Intl.RelativeTimeFormat(loc, { style: "narrow" });
  if (days < 30) return format.format(-days, "day");
  if (days < 365) return format.format(-Math.floor(days / 30), "month");
  return format.format(-Math.floor(days / 365), "year");
}

/**
 * Relative-time copy lives in the shared 5-locale message catalogue
 * so every surface renders the same wording.
 */
export function formatRelativeTime(
  iso: string | null,
  locale: SupportedLocale = "zh-TW",
): string {
  const loc = normalizeLocale(locale, "zh-TW");
  if (!iso) return t(loc, "time.relative.notSynced");
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return t(loc, "time.relative.justNow");
  if (diffMin < 60) return t(loc, "time.relative.minutesAgo", { count: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t(loc, "time.relative.hoursAgo", { count: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return t(loc, "time.relative.daysAgo", { count: diffDay });
  return compactAge(iso, loc);
}
