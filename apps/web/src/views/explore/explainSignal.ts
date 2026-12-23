import type { SupportedLocale } from "@asterism/core";
import { t, type MessageKey } from "../../i18n";
import { formatShortDate, formatStars } from "../../lib/format";
import { formatMemoryBoostLabel, formatVelocityRate } from "./helpers";
import type { UnifiedRow } from "./types";

const EXCLUDED_KEYS = {
  curated: "explore.why.excluded.curated",
  personal: "explore.why.excluded.personal",
  impractical: "explore.why.excluded.impractical",
} satisfies Record<string, MessageKey>;
/** Why a repository from Quick Capture is on the list. */
const CAPTURED: Record<SupportedLocale, string> = {
  "zh-TW": "由你透過快速收錄加入觀察",
  "zh-CN": "由你通过快速收录加入观察",
  en: "You added it with Quick Capture",
  ja: "クイック追加で自分が登録したリポジトリ",
  ko: "빠른 추가로 직접 등록한 저장소",
};
const MS_PER_HOUR = 3_600_000;

/** Human span between two ISO timestamps: hours below two days, days above. */
export function formatResonanceSpan(
  locale: SupportedLocale,
  firstAt: string,
  lastAt: string,
): string {
  const ms = Date.parse(lastAt) - Date.parse(firstAt);
  if (!Number.isFinite(ms)) return "";
  const hours = Math.max(1, Math.ceil(ms / MS_PER_HOUR));
  return hours < 48
    ? t(locale, "explore.why.spanHours", { count: hours })
    : t(locale, "explore.why.spanDays", { count: Math.round(hours / 24) });
}

function contributors(row: UnifiedRow): string {
  return row.starredBy
    .map((s) =>
      // For You rows only know the newest star date of the repo, not one per person.
      row.kind !== "for_you" && s.starredAt
        ? `@${s.login} (${formatShortDate(s.starredAt).replace("/", "-")})`
        : `@${s.login}`,
    )
    .join(", ");
}

/**
 * Explains why a row is on the list, using only values the ranking really used.
 * Missing data drops its line instead of being guessed.
 */
export function explainSignal(locale: SupportedLocale, row: UnifiedRow): string[] {
  const lines: string[] = [];
  const cjk = locale === "zh-TW" || locale === "zh-CN" || locale === "ja";
  const list = (items: string[]) => items.join(cjk ? "、" : ", ");
  const detail = row.detail ?? {};

  if (row.kind === "consensus") {
    const span =
      detail.firstAt && detail.lastAt
        ? formatResonanceSpan(locale, detail.firstAt, detail.lastAt)
        : "";
    if (span) {
      lines.push(
        t(locale, "explore.why.consensusSummary", { count: row.starredBy.length, span }),
      );
    }
    if (detail.score !== undefined) {
      lines.push(t(locale, "explore.why.score", { score: detail.score.toFixed(2) }));
    }
  } else if (row.kind === "gems") {
    if (row.starsWhenSeen !== undefined) {
      lines.push(
        t(locale, "explore.why.gemGrowth", {
          before: formatStars(row.starsWhenSeen),
          after: formatStars(row.repo.stars),
        }),
      );
    }
    if (detail.minStars !== undefined && detail.maxStars !== undefined) {
      lines.push(
        t(locale, "explore.why.gemFilters", { min: detail.minStars, max: detail.maxStars }),
      );
    }
    if (detail.excluded && detail.excluded.length > 0) {
      lines.push(
        t(locale, "explore.why.gemExcluded", {
          list: list(detail.excluded.map((kind) => t(locale, EXCLUDED_KEYS[kind]))),
        }),
      );
    }
    const source = row.starredBy[0];
    if (source && detail.weight !== undefined) {
      lines.push(
        t(locale, "explore.why.gemWeight", { login: source.login, weight: detail.weight }),
      );
    }
  } else if (row.kind === "for_you") {
    if (detail.matchKind === "topic") lines.push(t(locale, "explore.why.matchTopic"));
    else if (detail.matchKind === "similar_repo") lines.push(t(locale, "explore.why.matchSimilar"));
    else if (detail.matchKind === "memory") lines.push(t(locale, "explore.why.matchMemory"));
  } else {
    if (row.starsPerDay !== undefined) {
      lines.push(
        t(locale, "explore.why.velocity", {
          rate: formatVelocityRate(row.starsPerDay),
          days: row.ageDays ?? "?",
        }),
      );
    }
    if (detail.captured) lines.push(CAPTURED[locale]);
    else if (detail.scope === "global") lines.push(t(locale, "explore.why.trendingGlobal"));
    else if (detail.scope === "tailored") lines.push(t(locale, "explore.why.trendingTailored"));
  }

  if (row.matchedTopics && row.matchedTopics.length > 0) {
    lines.push(
      t(locale, "explore.why.topics", {
        topics: row.matchedTopics.map((topic) => `#${topic}`).join(" "),
      }),
    );
  }
  if (row.because && row.because.length > 0) {
    lines.push(t(locale, "explore.sharedBecause", { repos: list(row.because) }));
  }
  if (row.memoryBoost) {
    const boost = formatMemoryBoostLabel(locale, row.memoryBoost);
    if (boost) lines.push(boost);
  }
  if (row.kind !== "trending" && row.starredBy.length > 0) {
    lines.push(t(locale, "explore.why.contributors", { list: contributors(row) }));
  }
  return lines;
}
