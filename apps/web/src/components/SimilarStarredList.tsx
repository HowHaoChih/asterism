import { useEffect, useMemo, useState } from "react";
import { Columns, Star } from "@phosphor-icons/react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { t } from "../i18n";
import { formatStars } from "../lib/format";
import { MIN_SIMILARITY, findSimilarInLibrary } from "../lib/similarInLibrary";

const MAX_SHARED_CONCEPTS = 3;
/** The first scoring reads every known repo, so it waits until J / K comes to rest. */
const SETTLE_MS = 120;

const NOTHING_SIMILAR: Record<SupportedLocale, string> = {
  "zh-TW": "我的清單裡還沒有相近的專案。",
  "zh-CN": "我的清单里还没有相近的项目。",
  en: "Nothing in your library is close to this project yet.",
  ja: "マイリストには、まだ近いプロジェクトがありません。",
  ko: "내 목록에 아직 비슷한 프로젝트가 없습니다.",
};

interface SimilarStarredListProps {
  locale: SupportedLocale;
  repoFullName: string;
  /** Every known repo: the target may be unstarred, and word statistics need the whole set. */
  repos: Record<string, Repo>;
  /** `repoKey` of each repo in the user's library. When given, nothing else is listed. */
  libraryRepos?: ReadonlySet<string>;
  /** One-line summaries in the reader's language; the GitHub description is the fallback. */
  summaries?: Record<string, string>;
  /** Opens the repo in place. Without it every entry links to GitHub. */
  onOpenRepo?: (repo: Repo) => void;
  /** Says that nothing is similar, where the list is all there would be to read. */
  explainEmpty?: boolean;
  /** Opens this repo and the given one side by side. */
  onCompare?: (repo: Repo) => void;
}

const ITEM_CLASS =
  "row-interactive -mx-2.5 block w-[calc(100%+20px)] cursor-pointer rounded-[var(--radius-sm)] border-0 bg-transparent px-2.5 py-2 text-left no-underline";

/**
 * Repos of the user's library that are closest in concept, even when they share no words.
 * Scored locally. Without a real match it renders nothing, or says so with `explainEmpty`.
 */
export function SimilarStarredList({
  locale,
  repoFullName,
  repos,
  libraryRepos,
  summaries,
  onOpenRepo,
  onCompare,
  explainEmpty = false,
}: SimilarStarredListProps) {
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(repoFullName), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [repoFullName]);

  const similar = useMemo(() => {
    const found = settled ? findSimilarInLibrary(settled, repos, libraryRepos) : [];
    const strong = found.filter(({ similarity }) => similarity >= MIN_SIMILARITY);
    return strong.length > 0 ? strong : found.slice(0, 1);
  }, [settled, repos, libraryRepos]);
  if (settled !== repoFullName && libraryRepos?.size !== 0) {
    // Room for the heading and one entry, so that what follows stays where it is.
    return <div aria-hidden="true" data-section-placeholder className="min-h-[108px]" />;
  }
  if (similar.length === 0) {
    if (!explainEmpty) return null;
    return (
      <p
        data-testid="drawer-similar-empty"
        className="m-0 text-[13px] leading-[1.6]"
        style={{ color: "var(--ink-muted)" }}
      >
        {NOTHING_SIMILAR[locale] ?? NOTHING_SIMILAR.en}
      </p>
    );
  }

  return (
    <section data-testid="drawer-similar">
      <h3
        className="m-0 mb-1 text-[12px] font-semibold leading-[1.4]"
        style={{ color: "var(--ink-muted)" }}
      >
        {t(locale, "drawer.similar.heading")}
        {libraryRepos && ` · ${t(locale, "nav.library")}`}
      </h3>
      <ul className="m-0 list-none p-0">
        {similar.map(({ item: repo, similarity, sharedConcepts }) => {
          const percent = Math.round(similarity * 100);
          const [owner, name] = repo.fullName.split("/", 2);
          const text = summaries?.[repo.fullName] || repo.description;
          const body = (
            <>
              <span className="flex items-baseline gap-3">
                <span
                  className="font-mono-code min-w-0 flex-1 truncate text-[13px]"
                  style={{ color: "var(--ink)" }}
                >
                  <span style={{ color: "var(--ink-muted)" }}>{owner}/</span>
                  <span className="font-semibold">{name}</span>
                </span>
                <span
                  className="tabular inline-flex shrink-0 items-center gap-1 text-[12px]"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  <Star size={12} aria-hidden="true" style={{ color: "var(--ink-muted)" }} />
                  {formatStars(repo.stars)}
                </span>
              </span>
              {text && (
                <span
                  className="mt-0.5 line-clamp-1 break-words text-[13px] leading-[1.55]"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {text}
                </span>
              )}
              <span
                className={`mt-1 flex h-6 items-center gap-2 text-[12px] ${onCompare ? "pr-28" : ""}`}
                style={{ color: "var(--ink-muted)" }}
              >
                <span
                  aria-hidden="true"
                  className="h-[3px] w-8 shrink-0 overflow-hidden rounded-full bg-[var(--surface-active)]"
                >
                  <span
                    className="block h-full rounded-full bg-[var(--ink-secondary)]"
                    style={{ width: `${percent}%` }}
                  />
                </span>
                <span className="tabular shrink-0">
                  {t(locale, "drawer.similar.match", { percent })}
                </span>
                {similarity < MIN_SIMILARITY && (
                  <span className="shrink-0">{t(locale, "drawer.similar.weak")}</span>
                )}
                {/* A concept that does not fit wraps out of sight instead of being cut in half. */}
                <span className="flex h-[calc(18px*var(--font-scale,1))] min-w-0 flex-1 flex-wrap gap-x-1.5 overflow-hidden">
                  {sharedConcepts.slice(0, MAX_SHARED_CONCEPTS).map((concept) => (
                    <span
                      key={concept}
                      data-concept={concept}
                      className="font-mono-code max-w-full truncate text-[11.5px] leading-[18px] group-focus-within/similar:text-[var(--ink)] group-hover/similar:text-[var(--ink)]"
                    >
                      #{concept}
                    </span>
                  ))}
                </span>
              </span>
            </>
          );
          return (
            <li key={repo.fullName} data-repo={repo.fullName} className="group/similar relative">
              {onOpenRepo ? (
                <button
                  type="button"
                  className={ITEM_CLASS}
                  onClick={() => onOpenRepo(repo)}
                  title={t(locale, "drawer.similar.open", { repo: repo.fullName })}
                >
                  {body}
                </button>
              ) : (
                <a
                  href={repo.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={ITEM_CLASS}
                  title={t(locale, "drawer.similar.openGithub", { repo: repo.fullName })}
                >
                  {body}
                </a>
              )}
              {onCompare && (
                <button
                  type="button"
                  onClick={() => onCompare(repo)}
                  aria-label={t(locale, "drawer.similar.compareAria", {
                    current: repoFullName,
                    repo: repo.fullName,
                  })}
                  className="btn-secondary absolute bottom-2 right-0 h-6"
                  style={{ padding: "0 8px", fontSize: 12 }}
                >
                  <Columns size={13} weight="regular" aria-hidden="true" />
                  {t(locale, "drawer.similar.compare")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
