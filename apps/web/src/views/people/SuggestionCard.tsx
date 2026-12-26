import { useMemo, type ReactNode } from "react";
import { ArrowUpRight, UserPlus, X } from "@phosphor-icons/react";
import type { DiscoveryReason, SuggestedPerson, SupportedLocale } from "@asterism/core";
import { AvatarStack, UserAvatar } from "../../components/UserAvatar";
import type { MessageKey } from "../../i18n";

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Repositories named in the sentence; the others are only counted. */
const NAMED_REPOS = 3;
/** Stands in for the repository list while the sentence is translated. */
const SLOT = "\u0000";

/** The structured reasons, or ones rebuilt from the counters on older cached suggestions. */
function reasonsOf(s: SuggestedPerson): DiscoveryReason[] {
  if (s.reasons?.length) {
    // Co-stars and overlap count the same repositories; state it once.
    const hasCostar = s.reasons.some((r) => r.kind === "repo_costarrer");
    return s.reasons.filter((r) => !(hasCostar && r.kind === "repo_overlap"));
  }
  const reasons: DiscoveryReason[] = [];
  if (s.costar > 0) reasons.push({ kind: "repo_costarrer", count: s.costar, summary: "" });
  else if (s.overlap > 0) reasons.push({ kind: "repo_overlap", count: s.overlap, summary: "" });
  if (s.vouched > 0) {
    reasons.push({ kind: "vouched_by", count: s.vouched, logins: s.vouchedBy, summary: "" });
  }
  if (s.followed) reasons.push({ kind: "user_following", summary: "" });
  return reasons;
}

const REASON_KEY: Record<DiscoveryReason["kind"], MessageKey> = {
  vouched_by: "people.discover.reason.vouchedBy",
  user_following: "people.discover.reason.userFollowing",
  repo_costarrer: "people.discover.reason.repoCostarrer",
  repo_author: "people.discover.reason.repoAuthor",
  repo_overlap: "people.discover.reason.repoOverlap",
};

const isSharedCount = (r: DiscoveryReason) => r.kind === "repo_costarrer" || r.kind === "repo_overlap";

/** "You both starred A, B and 3 more", with each name as a link. */
function SharedSentence({
  tr,
  locale,
  repos,
  total,
}: {
  tr: Translate;
  locale: SupportedLocale;
  repos: readonly string[];
  total: number;
}) {
  const list = useMemo(() => new Intl.ListFormat(locale, { type: "conjunction" }), [locale]);
  const named = repos.slice(0, NAMED_REPOS);
  const more = Math.max(total, repos.length) - named.length;
  const items: ReactNode[] = named.map((repo) => (
    <a
      key={repo}
      href={`https://github.com/${repo}`}
      target="_blank"
      rel="noopener noreferrer"
      title={repo}
      className="people-repo-link font-semibold text-[var(--ink)] hover:underline"
    >
      {repo.slice(repo.indexOf("/") + 1)}
    </a>
  ));
  if (more > 0) items.push(tr("people.discover.sharedMore", { count: more }));

  // The formatter only sees positions, so a name can never be mistaken for punctuation.
  const parts = list.formatToParts(items.map((_, i) => String(i)));
  // Chinese lists read better with the enumeration comma than with a final "and".
  const isChinese = locale.startsWith("zh");
  const [before, after = ""] = tr("people.discover.sharedSentence", { repos: SLOT }).split(SLOT);
  return (
    <p className="m-0 min-w-0 break-words text-[14px] leading-[1.55] text-[var(--ink-secondary)]">
      {before}
      {parts.map((part) =>
        part.type === "element" ? items[Number(part.value)] : isChinese ? "、" : part.value,
      )}
      {after}
    </p>
  );
}

export function SuggestionCard({
  tr,
  locale,
  person: s,
  lead = false,
  orphan = false,
  onFollow,
  onDismiss,
}: {
  tr: Translate;
  locale: SupportedLocale;
  person: SuggestedPerson;
  /** The strongest suggestion: spans both columns and introduces the person. */
  lead?: boolean;
  /** The final card on a row of its own. */
  orphan?: boolean;
  onFollow: (login: string) => void;
  onDismiss: (login: string) => void;
}) {
  const reasons = reasonsOf(s);
  const hasShared = s.shared.length > 0;
  const evidence = reasons
    // The sentence already says which repositories are shared.
    .filter((r) => !(hasShared && isSharedCount(r)))
    .map((r) => tr(REASON_KEY[r.kind], { count: r.count ?? r.logins?.length ?? r.repos?.length ?? 1 }))
    .join(tr("people.discover.reason.separator"));
  const vouchers = reasons.find((r) => r.kind === "vouched_by")?.logins ?? [];
  const score = tr("people.discover.score", {
    score: Number.isFinite(s.score) ? s.score.toFixed(1) : "0.0",
  });
  const dismiss = `${tr("people.discover.ignore")} @${s.login}`;

  return (
    <article
      className={`sc-card card-surface flex min-w-0 flex-col gap-3 p-4 sm:p-5 ${lead ? "md:col-span-2" : ""}`}
      data-lead={lead ? "" : undefined}
      data-orphan={orphan ? "" : undefined}
    >
      <div className="sc-head flex items-center gap-3" title={score}>
        <UserAvatar login={s.login} avatarUrl={s.avatarUrl} size={36} />
        <div className="min-w-0 flex-1">
          <a
            href={`https://github.com/${s.login}`}
            target="_blank"
            rel="noopener noreferrer"
            className="people-name flex max-w-full items-center gap-1 font-mono-code text-[14px] font-semibold leading-5 hover:underline"
            style={{ color: "var(--ink)" }}
          >
            <span className="truncate">@{s.login}</span>
            <ArrowUpRight size={13} className="shrink-0" style={{ color: "var(--ink-faint)" }} />
          </a>
          {s.name && (
            <div className="truncate text-[12px] leading-4" style={{ color: "var(--ink-muted)" }}>
              {s.name}
            </div>
          )}
          <span className="sr-only">{score}</span>
        </div>
        <div className="sc-actions flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onDismiss(s.login)}
            className="sc-dismiss btn-ghost people-icon-button"
            aria-label={dismiss}
            title={dismiss}
          >
            <X size={14} />
          </button>
          <button
            type="button"
            onClick={() => onFollow(s.login)}
            className="sc-follow btn-secondary h-[30px]"
            style={{ padding: "0 10px", fontSize: 12.5 }}
          >
            <UserPlus size={14} />
            {tr("people.addButton")}
          </button>
        </div>
      </div>

      {hasShared && (
        <SharedSentence tr={tr} locale={locale} repos={s.shared} total={Math.max(s.costar, s.overlap)} />
      )}

      {lead && s.bio && (
        <p className="m-0 line-clamp-3 max-w-[72ch] text-[13px] leading-[1.55]" style={{ color: "var(--ink-muted)" }}>
          {s.bio}
        </p>
      )}

      {evidence && (
        <div className="sc-evidence flex items-center gap-2.5">
          <p
            className={`m-0 min-w-0 ${hasShared ? "text-[12px]" : "text-[14px]"} leading-[1.55]`}
            style={{ color: hasShared ? "var(--ink-muted)" : "var(--ink)" }}
          >
            {evidence}
          </p>
          <AvatarStack items={vouchers.map((login) => ({ login }))} size={20} />
        </div>
      )}
    </article>
  );
}
